// screenshot: gnome's screenshot ui, then tensaku when installed
// record: gpu-screen-recorder via the portal dialog, gnome's recorder otherwise
// record-region: gpu-screen-recorder on a picked area, gnome's recorder otherwise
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

const KEYS = ['screenshot', 'record', 'record-region'];
const SCREENSHOT_ONLY = 2; // UIMode isn't exported
const SIGINT = 2;
const SILENT =
  Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE;

export default class Capture extends Extension {
  settings = null;
  uiHandlers = [];
  recorder = null;
  indicator = null;

  enable() {
    this.settings = this.getSettings();
    this.bind('screenshot', () => this.screenshot());
    this.bind('record', () => this.record(false));
    this.bind('record-region', () => this.record(true));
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
    let capture = ['-w', 'portal', '-restore-portal-session', 'yes'];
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
      const { x, y } = rect;
      const [w, h] =
        rect.width > 1 && rect.height > 1 ? [rect.width, rect.height] : [0, 0];
      capture = ['-w', 'region', '-region', `${w}x${h}+${x}+${y}`];
    }
    this.start(gsr, capture);
  }

  start(gsr, capture) {
    const dir = GLib.build_filenamev([GLib.get_home_dir(), 'Videos']);
    GLib.mkdir_with_parents(dir, 0o755);
    const name = GLib.DateTime.new_now_local().format(
      'screenrecording-%F_%H-%M-%S.mp4',
    );
    let proc;
    try {
      proc = Gio.Subprocess.new(
        [
          gsr,
          ...capture,
          '-f',
          '60',
          '-a',
          'default_output',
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
    this.showIndicator('media-record-symbolic', () => this.stop());
    // the indicator goes away whenever the recorder exits, crash included
    proc.wait_async(null, () => {
      if (this.recorder !== proc) return;
      this.recorder = null;
      this.hideIndicator();
    });
  }

  stop() {
    this.recorder?.send_signal(SIGINT);
  }

  // styled like gnome's own screen sharing indicator
  showIndicator(icon, onClick) {
    this.hideIndicator();
    this.indicator = new PanelMenu.Button(0.0, this.metadata.name, true);
    this.indicator.add_style_class_name('screen-sharing-indicator');
    this.indicator.add_child(
      new St.Icon({ icon_name: icon, style_class: 'system-status-icon' }),
    );
    if (onClick) {
      const click = new Clutter.ClickGesture();
      click.connect('recognize', onClick);
      this.indicator.add_action(click);
    }
    Main.panel.addToStatusArea(this.uuid, this.indicator, 0, 'right');
  }

  hideIndicator() {
    this.indicator?.destroy();
    this.indicator = null;
  }
}
