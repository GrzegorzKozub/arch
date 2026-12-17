// take-annotated-screenshot: gnome's screenshot ui, then tensaku when
// installed
// take-annotated-window-screenshot: the focused window without its frame,
// then tensaku when installed, the clipboard otherwise
// take-screenshot, take-window-screenshot: the same without tensaku, just the
// file and the clipboard
// record-region: gpu-screen-recorder on a picked area, gnome's recorder
// otherwise
// record-screen: gpu-screen-recorder on the monitor under the pointer,
// gnome's recorder otherwise
// the -with-audio variants add the selected input, gpu-screen-recorder only
// the record keys stop a running recording, and so does a click on the red
// indicator; clips under 3 seconds are discarded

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

const KEYS = [
  'take-annotated-screenshot',
  'take-annotated-window-screenshot',
  'take-screenshot',
  'take-window-screenshot',
  'record-region',
  'record-region-with-audio',
  'record-screen',
  'record-screen-with-audio',
];
const SCREENSHOT_ONLY = 2; // UIMode isn't exported
const SIGINT = 2;
// shorter clips are discarded: mostly a start and stop in quick succession,
// and one stopped before any frames are written has no index and won't play
// (µs)
const MIN_CLIP = 3e6;
const RED = 'screen-recording-indicator';
const ORANGE = 'screen-sharing-indicator';
const SILENT =
  Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE;

export default class Capture extends Extension {
  settings = null;
  uiHandlers = [];
  recorder = null;
  output = null;
  startedAt = 0;
  indicators = [];
  label = null;
  watch = 0;

  enable() {
    this.settings = this.getSettings();
    this.bind('take-annotated-screenshot', () => this.screenshot());
    this.bind('take-annotated-window-screenshot', () =>
      this.screenshotWindow(),
    );
    this.bind('take-screenshot', () => this.screenshot(false));
    this.bind('take-window-screenshot', () => this.screenshotWindow(false));
    this.bind('record-region', () => this.record(true, false));
    this.bind('record-region-with-audio', () => this.record(true, true));
    this.bind('record-screen', () => this.record(false, false));
    this.bind('record-screen-with-audio', () => this.record(false, true));
  }

  disable() {
    KEYS.forEach((key) => Main.wm.removeKeybinding(key));
    this.disconnectUi();
    this.recorder?.send_signal(SIGINT);
    this.recorder = null;
    this.hideIndicators();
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

  screenshot(annotate = true) {
    const ui = Main.screenshotUI;
    const tensaku = annotate && GLib.find_program_in_path('tensaku');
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

  // straight from the shell, so no portal dialog or permission prompt; named
  // and placed like gnome's own shots
  async screenshotWindow(annotate = true) {
    const dir = GLib.build_filenamev([
      GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_PICTURES) ??
        GLib.get_home_dir(),
      'Screenshots',
    ]);
    GLib.mkdir_with_parents(dir, 0o755);
    const name = GLib.DateTime.new_now_local().format(
      'Screenshot From %Y-%m-%d %H-%M-%S',
    );
    let file, stream;
    for (let i = 0; !stream; i++) {
      file = Gio.File.new_for_path(
        GLib.build_filenamev([dir, `${name}${i ? `-${i}` : ''}.png`]),
      );
      try {
        stream = file.create(Gio.FileCreateFlags.NONE, null);
      } catch (e) {
        if (!e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.EXISTS)) {
          logError(e);
          return;
        }
      }
    }
    try {
      await new Shell.Screenshot().screenshot_window(false, false, stream);
      stream.close(null);
    } catch (e) {
      // no focused window, the desktop for one
      logError(e);
      try {
        stream.close(null);
        file.delete(null);
      } catch {
        // already gone
      }
      return;
    }
    const tensaku = annotate && GLib.find_program_in_path('tensaku');
    if (tensaku) {
      this.annotate(tensaku, file);
      return;
    }
    const [, bytes] = file.load_contents(null);
    St.Clipboard.get_default().set_content(
      St.ClipboardType.CLIPBOARD,
      'image/png',
      new GLib.Bytes(bytes),
    );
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

  async record(region, audio) {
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
      this.addIndicator('area', ORANGE, 'screenshot-ui-area-symbolic');
      let rect;
      try {
        rect = await new SelectArea().selectAsync();
      } catch {
        rect = null;
      }
      this.hideIndicators();
      if (!rect) return;
      // a click records the whole monitor under it
      ({ x, y } = rect);
      if (rect.width > 1 && rect.height > 1) [w, h] = [rect.width, rect.height];
    }
    this.start(gsr, ['-w', `${w}x${h}+${x}+${y}`], audio);
  }

  start(gsr, capture, audio) {
    // same place and name as gnome's own recorder, only the extension differs
    const videos =
      GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_VIDEOS) ??
      GLib.get_home_dir();
    const dir = GLib.build_filenamev([videos, 'Screencasts']);
    GLib.mkdir_with_parents(dir, 0o755);
    const name = GLib.DateTime.new_now_local().format(
      'Screencast From %Y-%m-%d %H-%M-%S.mp4',
    );
    const output = Gio.File.new_for_path(GLib.build_filenamev([dir, name]));
    let proc;
    try {
      proc = Gio.Subprocess.new(
        // tuned for sharing on github and teams: h264 plays everywhere, 1080p
        // is the logical size of a 4k screen at 200%, constant quality keeps
        // text sharp, and faststart lets playback begin before the download
        // ends (it replaces hybrid_fragmented, so a hard crash leaves an
        // unplayable file); audio is whichever input gnome has selected, in
        // the default opus
        [
          gsr,
          ...capture,
          ...(audio ? ['-a', 'default_input'] : []),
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
          output.get_path(),
        ],
        SILENT,
      );
    } catch (e) {
      logError(e);
      return;
    }
    this.recorder = proc;
    this.output = output;
    this.startedAt = 0;
    this.addIndicator('record', RED, 'screencast-stop-symbolic', () =>
      this.stop(),
    );
    this.watch = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 100, () =>
      this.tick(),
    );
    // the indicator goes away whenever the recorder exits, crash included
    proc.wait_async(null, () => {
      if (this.recorder !== proc) return;
      this.recorder = null;
      const elapsed = this.startedAt
        ? GLib.get_monotonic_time() - this.startedAt
        : 0;
      if (elapsed < MIN_CLIP) {
        try {
          output.delete(null);
        } catch {
          // never written
        }
      }
      this.hideIndicators();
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

  // the recorder takes a moment to start and creates the file once it has,
  // so that starts the clock
  tick() {
    const now = GLib.get_monotonic_time();
    if (!this.startedAt && this.output.query_exists(null)) this.startedAt = now;
    const elapsed = this.startedAt ? now - this.startedAt : 0;
    const s = Math.floor(elapsed / 1e6);
    this.label.text = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    return GLib.SOURCE_CONTINUE;
  }

  stop() {
    this.recorder?.send_signal(SIGINT);
  }

  // built like gnome's own panel indicators: the red recording one shows the
  // elapsed time, which tick() keeps up, and stops the recording on a click;
  // the orange one, for the area pick, only shows (gnome adds its own
  // microphone one with audio)
  addIndicator(role, style, icon, onClick) {
    const button = new PanelMenu.Button(0.0, this.metadata.name, true);
    button.add_style_class_name(style);
    const box = new St.BoxLayout();
    button.add_child(box);
    if (onClick) {
      this.label = new St.Label({
        text: '0:00',
        y_align: Clutter.ActorAlign.CENTER,
      });
      box.add_child(this.label);
      const click = new Clutter.ClickGesture();
      click.connect('recognize', onClick);
      button.add_action(click);
    } else {
      // no hover highlight or focus, as there is nothing to click
      button.reactive = false;
      button.can_focus = false;
      button.track_hover = false;
    }
    box.add_child(new St.Icon({ icon_name: icon }));
    Main.panel.addToStatusArea(`${this.uuid}-${role}`, button, 0, 'right');
    this.indicators.push(button);
  }

  hideIndicators() {
    if (this.watch) GLib.source_remove(this.watch);
    this.watch = 0;
    this.label = null;
    this.indicators.forEach((button) => button.destroy());
    this.indicators = [];
  }
}
