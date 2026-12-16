// capture-screenshot: gnome's screenshot ui, then tensaku when installed
// capture-record: gpu-screen-recorder on the monitor under the pointer,
// gnome's recorder otherwise
// capture-record-region: gpu-screen-recorder on a picked area, gnome's
// recorder otherwise
// the record keys stop a running recording, and so does a click on the
// indicator

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import {
  SelectArea,
  showScreenRecordingUI,
} from 'resource:///org/gnome/shell/ui/screenshot.js';

const KEYS = ['capture-screenshot', 'capture-record', 'capture-record-region'];
const SCREENSHOT_ONLY = 2; // UIMode isn't exported
const SIGINT = 2;
const SILENT =
  Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE;

export default class Capture extends Extension {
  settings = null;
  uiHandlers = [];
  recorder = null;
  indicator = null;
  timer = 0;

  enable() {
    this.settings = this.getSettings();
    this.bind('capture-screenshot', () => this.screenshot());
    this.bind('capture-record', () => this.record(false));
    this.bind('capture-record-region', () => this.record(true));
  }

  disable() {
    KEYS.forEach((key) => Main.wm.removeKeybinding(key));
    this.disconnectUi();
    this.stop();
    this.recorder = null;
    this.hideIndicator();
    this.settings = null;
  }

  bind(key, handler) {
    Main.wm.addKeybinding(
      key,
      this.settings,
      Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
      Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW,
      handler,
    );
  }

  // screenshot

  screenshot() {
    const ui = Main.screenshotUI;
    const tensaku = GLib.find_program_in_path('tensaku');
    this.disconnectUi();
    if (tensaku) {
      // without tensaku the shot stays where gnome saved it
      this.uiHandlers = [
        ui.connect('screenshot-taken', (_, file) => {
          this.disconnectUi();
          this.annotate(tensaku, file);
        }),
        ui.connect('closed', () => this.disconnectUi()),
      ];
    }
    ui.open(SCREENSHOT_ONLY).catch((e) => {
      this.disconnectUi();
      logError(e);
    });
  }

  disconnectUi() {
    this.uiHandlers.forEach((id) => Main.screenshotUI.disconnect(id));
    this.uiHandlers = [];
  }

  annotate(tensaku, file) {
    let proc;
    try {
      proc = Gio.Subprocess.new(
        [tensaku, '--filename', file.get_path()],
        SILENT,
      );
    } catch (e) {
      logError(e);
      return;
    }
    proc.wait_async(null, () => {
      try {
        file.delete(null);
      } catch {
        // already gone
      }
    });
  }

  // record

  async record(region) {
    if (this.recorder) {
      this.stop();
      return;
    }
    const ui = Main.screenshotUI;
    if (ui.screencast_in_progress) {
      ui.stopScreencast().catch(logError);
      return;
    }
    const gsr = GLib.find_program_in_path('gpu-screen-recorder');
    if (!gsr) {
      showScreenRecordingUI();
      return;
    }
    // -w WxH+X+Y captures through kms and takes logical pixels, like the
    // pointer and SelectArea; 0x0 means the whole monitor at that point.
    // portal capture is out: gnome on nvidia hands it shared memory frames,
    // which gpu-screen-recorder refuses
    let [x, y] = global.get_pointer();
    let [w, h] = [0, 0];
    if (region) {
      this.showIndicator('screenshot-ui-area-symbolic');
      let rect;
      try {
        rect = await new SelectArea().selectAsync();
      } catch {
        rect = null;
      }
      this.hideIndicator();
      if (!rect) return;
      // a click records the whole monitor under it
      ({ x, y } = rect);
      if (rect.width > 1 && rect.height > 1) [w, h] = [rect.width, rect.height];
    }
    this.start(gsr, ['-w', `${w}x${h}+${x}+${y}`]);
  }

  start(gsr, capture) {
    // same place and name as gnome's own recorder, only the extension differs
    const videos =
      GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_VIDEOS) ??
      GLib.get_home_dir();
    const dir = GLib.build_filenamev([videos, 'Screencasts']);
    GLib.mkdir_with_parents(dir, 0o755);
    const name = GLib.DateTime.new_now_local().format(
      'Screencast From %Y-%m-%d %H-%M-%S.mp4',
    );
    let proc;
    try {
      proc = Gio.Subprocess.new(
        // tuned for sharing on github and teams: h264 plays everywhere, 1080p
        // is the logical size of a 4k screen at 200%, constant quality keeps
        // text sharp, no audio, and faststart lets playback begin before the
        // download ends (it replaces hybrid_fragmented, so a hard crash
        // leaves an unplayable file)
        [
          gsr,
          ...capture,
          '-k',
          'h264',
          '-bm',
          'qp',
          '-q',
          'very_high',
          '-tune',
          'quality',
          '-s',
          '1920x1080',
          '-f',
          '60',
          '-ffmpeg-opts',
          'movflags=faststart',
          '-o',
          GLib.build_filenamev([dir, name]),
        ],
        SILENT,
      );
    } catch (e) {
      logError(e);
      return;
    }
    this.recorder = proc;
    this.showIndicator('screencast-stop-symbolic', () => this.stop());
    // the indicator goes away whenever the recorder exits, crash included
    proc.wait_async(null, () => {
      if (this.recorder !== proc) return;
      this.recorder = null;
      this.hideIndicator();
      this.removeNvidiaProfile();
    });
  }

  // gpu-screen-recorder drops an nvidia driver profile into ~/.nv on every
  // start, with no flag to skip it; only its own file goes, then empty dirs
  removeNvidiaProfile() {
    const nv = GLib.build_filenamev([GLib.get_home_dir(), '.nv']);
    const rcd = GLib.build_filenamev([nv, 'nvidia-application-profiles-rc.d']);
    [
      GLib.build_filenamev([rcd, '10-gsr-cuda-no-stable-perf-limit']),
      rcd,
      nv,
    ].forEach((path) => {
      try {
        Gio.File.new_for_path(path).delete(null);
      } catch {
        // missing, or a dir that still holds something else
      }
    });
  }

  stop() {
    this.recorder?.send_signal(SIGINT);
  }

  // built like gnome's own screen recording indicator: elapsed time, then the
  // icon, in a box the theme spaces out; a clickable one counts the time
  showIndicator(icon, onClick) {
    this.hideIndicator();
    this.indicator = new PanelMenu.Button(0.0, this.metadata.name, true);
    this.indicator.add_style_class_name('screen-recording-indicator');
    const box = new St.BoxLayout();
    this.indicator.add_child(box);
    if (onClick) {
      const label = new St.Label({ y_align: Clutter.ActorAlign.CENTER });
      box.add_child(label);
      const started = GLib.get_monotonic_time();
      const tick = () => {
        const s = Math.floor((GLib.get_monotonic_time() - started) / 1e6);
        label.text = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
        return GLib.SOURCE_CONTINUE;
      };
      tick();
      this.timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, tick);
      const click = new Clutter.ClickGesture();
      click.connect('recognize', onClick);
      this.indicator.add_action(click);
    }
    box.add_child(new St.Icon({ icon_name: icon }));
    Main.panel.addToStatusArea(this.uuid, this.indicator, 0, 'right');
  }

  hideIndicator() {
    if (this.timer) GLib.source_remove(this.timer);
    this.timer = 0;
    this.indicator?.destroy();
    this.indicator = null;
  }
}
