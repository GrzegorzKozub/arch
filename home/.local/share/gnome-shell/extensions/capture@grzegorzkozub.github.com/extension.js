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

const SCREENSHOT_ONLY = 2; // UIMode isn't exported
const SIGINT = 2;
// shorter clips are discarded: mostly a start and stop in quick succession,
// and one stopped before any frames are written has no index and won't play
// (µs)
const MIN_CLIP = 3e6;
const RED = 'screen-recording-indicator';
const ORANGE = 'screen-sharing-indicator';
// its info goes to stderr too, so stderr is read for the errors
const RECORDER_FLAGS =
  Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_PIPE;
const SILENT =
  Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE;

export default class Capture extends Extension {
  settings = null;
  keys = [];
  uiHandlers = [];
  selecting = false;
  recorder = null;
  output = null;
  startedAt = 0;
  indicators = [];
  label = null;
  watch = 0;

  enable() {
    this.settings = this.getSettings();
    const bindings = {
      'take-annotated-screenshot': () => this.screenshot(true),
      'take-annotated-window-screenshot': () => this.screenshotWindow(true),
      'take-screenshot': () => this.screenshot(false),
      'take-window-screenshot': () => this.screenshotWindow(false),
      'record-region': () => this.record(true, false),
      'record-region-with-audio': () => this.record(true, true),
      'record-screen': () => this.record(false, false),
      'record-screen-with-audio': () => this.record(false, true),
    };
    for (const [key, handler] of Object.entries(bindings)) {
      this.bind(key, handler);
    }
    this.keys = Object.keys(bindings);
  }

  disable() {
    this.keys.forEach((key) => Main.wm.removeKeybinding(key));
    this.keys = [];
    this.disconnectUi();
    if (this.recorder) {
      this.recorder.send_signal(SIGINT);
      this.recorder = null;
      this.removeNvidiaProfile();
    }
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

  screenshot(annotate) {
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

  disconnectUi() {
    this.uiHandlers.forEach((id) => Main.screenshotUI.disconnect(id));
    this.uiHandlers = [];
  }

  // straight from the shell, so no portal dialog or permission prompt
  async screenshotWindow(annotate) {
    if (!global.display.focus_window) return;
    const file = this.newFile(
      GLib.UserDirectory.DIRECTORY_PICTURES,
      'Screenshots',
      'Screenshot From',
      'png',
    );
    let stream;
    try {
      stream = file.create(Gio.FileCreateFlags.NONE, null);
    } catch (e) {
      logError(e);
      return;
    }
    try {
      await new Shell.Screenshot().screenshot_window(false, false, stream);
      stream.close(null);
    } catch (e) {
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

  // named and placed like gnome's own, with -1, -2, ... when the name is taken
  newFile(directory, folder, prefix, extension) {
    const dir = GLib.build_filenamev([
      GLib.get_user_special_dir(directory) ?? GLib.get_home_dir(),
      folder,
    ]);
    GLib.mkdir_with_parents(dir, 0o755);
    const name = GLib.DateTime.new_now_local().format(
      `${prefix} %Y-%m-%d %H-%M-%S`,
    );
    for (let i = 0; ; i++) {
      const file = Gio.File.new_for_path(
        GLib.build_filenamev([dir, `${name}${i ? `-${i}` : ''}.${extension}`]),
      );
      if (!file.query_exists(null)) return file;
    }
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
      if (this.selecting) return;
      this.selecting = true;
      this.addIndicator('area', ORANGE, 'screenshot-ui-area-symbolic');
      let rect;
      try {
        rect = await new SelectArea().selectAsync();
      } catch {
        rect = null;
      }
      this.selecting = false;
      this.hideIndicators();
      // disabled while picking
      if (!rect || !this.settings) return;
      // a click records the whole monitor under it
      ({ x, y } = rect);
      if (rect.width > 1 && rect.height > 1) [w, h] = [rect.width, rect.height];
    }
    this.start(gsr, ['-w', `${w}x${h}+${x}+${y}`], audio);
  }

  start(gsr, capture, audio) {
    const output = this.newFile(
      GLib.UserDirectory.DIRECTORY_VIDEOS,
      'Screencasts',
      'Screencast From',
      'mp4',
    );
    let proc;
    try {
      proc = Gio.Subprocess.new(
        [
          gsr,
          ...capture,
          // the input selected in gnome, in the default opus
          ...(audio ? ['-a', 'default_input'] : []),
          // plays everywhere
          '-k',
          'h264',
          // constant quality, keeps text sharp
          '-bm',
          'qp',
          '-q',
          'very_high',
          // slower nvenc preset, better quality for the same size
          '-tune',
          'quality',
          // at most the logical size of a 4k screen at 200%
          '-s',
          '1920x1080',
          '-f',
          '60',
          // index first, so playback starts before the download ends; this
          // replaces hybrid_fragmented, so a hard crash leaves an unplayable
          // file
          '-ffmpeg-opts',
          'movflags=faststart',
          '-o',
          output.get_path(),
        ],
        RECORDER_FLAGS,
      );
    } catch (e) {
      logError(e);
      return;
    }
    this.recorder = proc;
    this.logErrors(proc);
    this.output = output;
    this.startedAt = 0;
    this.addIndicator('record', RED, 'screencast-stop-symbolic', () =>
      this.stop(),
    );
    this.watch = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 100, () =>
      this.tick(),
    );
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

  // error lines and the indented details after them, like the monitor list
  logErrors(proc) {
    const lines = new Gio.DataInputStream({
      base_stream: proc.get_stderr_pipe(),
    });
    let inError = false;
    const next = () =>
      lines.read_line_async(GLib.PRIORITY_DEFAULT, null, (_, result) => {
        let line;
        try {
          [line] = lines.read_line_finish_utf8(result);
        } catch (e) {
          logError(e);
          return;
        }
        if (line === null) return;
        inError = /\berror\b/i.test(line) || (inError && /^\s/.test(line));
        if (inError) console.error(`gpu-screen-recorder: ${line}`);
        next();
      });
    next();
  }

  // styled like gnome's own panel indicators; gnome adds its own microphone
  // one when recording audio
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
      button.reactive = false;
      button.can_focus = false;
      button.track_hover = false;
    }
    box.add_child(new St.Icon({ icon_name: icon }));
    Main.panel.addToStatusArea(`${this.uuid}-${role}`, button, 0, 'right');
    this.indicators.push(button);
  }

  // the recorder takes a moment to start and creates the file once it has,
  // so that starts the clock
  tick() {
    const now = GLib.get_monotonic_time();
    if (!this.startedAt && this.output.query_exists(null)) this.startedAt = now;
    const elapsed = this.startedAt ? now - this.startedAt : 0;
    const s = Math.floor(elapsed / 1e6);
    const text = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    if (this.label.text !== text) this.label.text = text;
    return GLib.SOURCE_CONTINUE;
  }

  stop() {
    this.recorder?.send_signal(SIGINT);
  }

  hideIndicators() {
    if (this.watch) GLib.source_remove(this.watch);
    this.watch = 0;
    this.label = null;
    this.indicators.forEach((button) => button.destroy());
    this.indicators = [];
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
}
