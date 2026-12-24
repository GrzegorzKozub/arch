#!/usr/bin/env bash
set -eo pipefail -ux

# privacy & security > location (here for night light)

gsettings set org.gnome.system.location enabled true

# displays

gsettings set org.gnome.settings-daemon.plugins.color night-light-enabled true # depends on colord.service
gsettings set org.gnome.settings-daemon.plugins.color night-light-schedule-automatic true

SOURCE="${BASH_SOURCE%/*}"/home/.config/monitors.$HOST.xml
TARGET=$XDG_CONFIG_HOME/monitors.xml

[[ -f $SOURCE ]] && cp "$SOURCE" "$TARGET"
[[ -f ${TARGET}~ ]] && rm "${TARGET}"~

# power

if [[ $HOST == 'drifter' ]]; then

  gsettings set org.gnome.desktop.session idle-delay 300
  gsettings set org.gnome.settings-daemon.plugins.power ambient-enabled false
  gsettings set org.gnome.settings-daemon.plugins.power power-button-action 'interactive'

fi

[[ $HOST =~ ^(player|worker)$ ]] &&
  gsettings set org.gnome.desktop.session idle-delay 600

gsettings set org.gnome.settings-daemon.plugins.power idle-brightness 25

gsettings set org.gnome.settings-daemon.plugins.power sleep-inactive-ac-timeout 3600
gsettings set org.gnome.settings-daemon.plugins.power sleep-inactive-battery-timeout 600

gsettings set org.gnome.SessionManager logout-prompt false

# multitasking > general

gsettings set org.gnome.desktop.interface enable-hot-corners false

# appearance

DIR=$XDG_DATA_HOME/backgrounds

[[ -e $DIR ]] && rm -rf "$DIR"
ln -s ~/code/walls "$DIR"

FILE="file:///home/$USER/.local/share/backgrounds/women.jpg"

gsettings set org.gnome.desktop.background picture-uri "$FILE"
gsettings set org.gnome.desktop.background picture-uri-dark "$FILE"

gsettings set org.gnome.desktop.screensaver picture-uri "$FILE"

# apps > amberol

dconf reset -f /io/bassi/Amberol/

gsettings set io.bassi.Amberol background-play false

# apps > calculator

dconf reset -f /org/gnome/calculator/

# apps > extensions

dconf reset -f /org/gnome/Extensions/

if [[ $HOST == 'drifter' ]]; then

  gsettings set org.gnome.Extensions window-height 504
  gsettings set org.gnome.Extensions window-width 800

fi

if [[ $HOST =~ ^(player|worker)$ ]]; then

  gsettings set org.gnome.Extensions window-height 655
  gsettings set org.gnome.Extensions window-width 720

fi

gsettings set org.gnome.shell disable-extension-version-validation true

DIR=$XDG_DATA_HOME/gnome-shell/extensions
[[ -d $DIR ]] || mkdir -p "$DIR"

EXTENSIONS=(
  'appindicatorsupport@rgcjonas.gmail.com'
  'blur-my-shell@aunetx'
  'capture@grzegorzkozub.github.com'
  'rounded-window-corners@fxgn'
  'windows@grzegorzkozub.github.com'
)
  # 'user-theme@gnome-shell-extensions.gcampax.github.com'

for NAME in capture windows; do
  cp -R "${BASH_SOURCE%/*}"/home/.local/share/gnome-shell/extensions/"$NAME"@grzegorzkozub.github.com "$DIR"
  pushd "$DIR"/"$NAME"@grzegorzkozub.github.com && glib-compile-schemas schemas && popd
done

# if [[ $HOST == 'worker' ]]; then
#
#   cp -R "${BASH_SOURCE%/*}"/home/.local/share/gnome-shell/extensions/unredirect@grzegorzkozub.github.com "$DIR"
#   EXTENSIONS+=('unredirect@grzegorzkozub.github.com')
#
# fi

FRESH=0
for NAME in "${EXTENSIONS[@]}"; do gnome-extensions enable "$NAME" || FRESH=1; done
[[ $FRESH == 1 ]] &&
  gsettings set org.gnome.shell enabled-extensions "[$(printf "'%s', " "${EXTENSIONS[@]}" | sed 's/, $//')]"

# apps > extensions > appindicator and kstatusnotifieritem support

dconf reset -f /org/gnome/shell/extensions/appindicator/

gsettings set org.gnome.shell.extensions.appindicator legacy-tray-enabled false

# apps > extensions > blur my shell

dconf reset -f /org/gnome/shell/extensions/blur-my-shell/

gsettings set org.gnome.shell.extensions.blur-my-shell.panel override-background-dynamically true

# apps > extensions > rounded window corners reborn

dconf reset -f /org/gnome/shell/extensions/rounded-window-corners-reborn/

gsettings set org.gnome.shell.extensions.rounded-window-corners-reborn settings-version 9 # prevent settings reset by the extension

gsettings set org.gnome.shell.extensions.rounded-window-corners-reborn global-rounded-corner-settings \
  "{'padding': <{'left': uint32 1, 'right': 1, 'top': 1, 'bottom': 1}>,
    'keepRoundedCorners': <{'maximized': false, 'fullscreen': false}>,
    'borderRadius': <uint32 8>,
    'smoothing': <0.0>,
    'borderColor': <(0.5, 0.5, 0.5, 1.0)>,
    'enabled': <true>}"

# apps > files

dconf reset -f /org/gnome/nautilus/

gsettings set org.gnome.nautilus.preferences default-folder-viewer 'list-view'

dconf reset -f /org/gtk/settings/file-chooser/
dconf reset -f /org/gtk/gtk4/settings/file-chooser/

while IFS= read -r DIR; do
  dconf reset -f "/org/gnome/portal/filechooser/$DIR"
done < <(dconf list /org/gnome/portal/filechooser/)

dconf write /org/gtk/settings/file-chooser/show-hidden true
dconf write /org/gtk/settings/file-chooser/sort-directories-first true

if [[ $HOST == 'drifter' ]]; then

  dconf write /org/gnome/nautilus/window-state/initial-size-file-chooser '(800, 504)'
  dconf write /org/gtk/settings/file-chooser/window-position '(26, 23)'
  dconf write /org/gtk/settings/file-chooser/window-size '(800, 457)'

fi

if [[ $HOST =~ ^(player|worker)$ ]]; then

  dconf write /org/gnome/nautilus/window-state/initial-size-file-chooser '(720, 655)'
  dconf write /org/gtk/settings/file-chooser/window-position '(26, 23)'
  dconf write /org/gtk/settings/file-chooser/window-size '(720, 608)'

fi

xdg-mime default org.gnome.Nautilus.desktop inode/directory

# apps > image viewer

xdg-mime default org.gnome.Loupe.desktop image/jpeg
xdg-mime default org.gnome.Loupe.desktop image/png

# apps > keepassxc

dconf write /org/gnome/settings-daemon/global-shortcuts/applications "['org.keepassxc.KeePassXC']"
dconf write /org/gnome/settings-daemon/global-shortcuts/org.keepassxc.KeePassXC/shortcuts \
  "[('autotype', {'shortcuts': <['<Control><Alt>p']>, 'description': <'Trigger global Auto-Type'>})]"

# apps > mission center

dconf reset -f /io/missioncenter/MissionCenter/

gsettings set io.missioncenter.MissionCenter first-time-running false

if [[ $HOST == 'drifter' ]]; then

  gsettings set io.missioncenter.MissionCenter window-height 600
  gsettings set io.missioncenter.MissionCenter window-width 960

fi

if [[ $HOST =~ ^(player|worker)$ ]]; then

  gsettings set io.missioncenter.MissionCenter window-height 786
  gsettings set io.missioncenter.MissionCenter window-width 1080

fi

# apps > papers

dconf reset -f /org/gnome/papers/

if [[ $HOST == 'drifter' ]]; then

  gsettings set org.gnome.Papers.Default window-height 600
  gsettings set org.gnome.Papers.Default window-width 960

fi

if [[ $HOST =~ ^(player|worker)$ ]]; then

  gsettings set org.gnome.Papers.Default window-height 786
  gsettings set org.gnome.Papers.Default window-width 1080

fi

gsettings set org.gnome.Papers.Default show-sidebar false

xdg-mime default org.gnome.Papers.desktop application/pdf

# apps > passwords and keys

dconf reset -f /apps/seahorse/

if [[ $HOST == 'drifter' ]]; then

  dconf write /apps/seahorse/windows/key-manager/height 457
  dconf write /apps/seahorse/windows/key-manager/width 800

fi

if [[ $HOST =~ ^(player|worker)$ ]]; then

  dconf write /apps/seahorse/windows/key-manager/height 608
  dconf write /apps/seahorse/windows/key-manager/width 720

fi

# apps > settings

dconf reset -f /org/gnome/control-center/

[[ $HOST == 'drifter' ]] &&
  gsettings set org.gnome.Settings window-state '(800, 504, false)'

[[ $HOST =~ ^(player|worker)$ ]] &&
  gsettings set org.gnome.Settings window-state '(720, 655, false)'

# apps > tweaks

dconf reset -f /org/gnome/tweaks/

gsettings set org.gnome.tweaks show-extensions-notice false

# apps > tweaks > appearance

gsettings set org.gnome.desktop.interface icon-theme 'Papirus'

gsettings set org.gnome.desktop.sound event-sounds false

# apps > tweaks > fonts

gsettings set org.gnome.desktop.interface monospace-font-name 'Cascadia Code NF Regular 10'

gsettings set org.gnome.desktop.interface font-antialiasing 'rgba'

# gsettings set org.gnome.desktop.interface text-scaling-factor 1

# apps > tweaks > windows

gsettings set org.gnome.mutter center-new-windows true

# apps > weather

dconf reset -f /org/gnome/Weather/

if [[ $HOST == 'drifter' ]]; then

  gsettings set org.gnome.Weather window-height 504
  gsettings set org.gnome.Weather window-width 800

fi

if [[ $HOST =~ ^(player|worker)$ ]]; then

  gsettings set org.gnome.Weather window-height 655
  gsettings set org.gnome.Weather window-width 720

fi

LOC="[<(uint32 2, <('Warsaw', 'EPWA', true, [(0.91048009894147275, 0.36593737231924195)], [(0.91193453416703718, 0.36651914291880922)])>)>]"

gsettings set org.gnome.Weather locations "$LOC"
gsettings set org.gnome.shell.weather locations "$LOC"

gsettings set org.gnome.shell.weather automatic-location true

# notifications

dconf reset -f /org/gnome/desktop/notifications/

gsettings set org.gnome.desktop.notifications show-banners false
gsettings set org.gnome.desktop.notifications show-in-lock-screen false

gsettings set org.gnome.settings-daemon.plugins.housekeeping donation-reminder-enabled false

# search

gsettings set org.gnome.desktop.search-providers disabled "[
  'org.gnome.Calculator.desktop',
  'org.gnome.Nautilus.desktop',
  'org.gnome.Terminal.desktop',
  'org.gnome.seahorse.Application.desktop'
]"

  # 'org.gnome.Characters.desktop',

gsettings set org.gnome.desktop.search-providers enabled '[]'

gsettings set org.gnome.desktop.search-providers disable-external false

# digital wellbeing

gsettings set org.gnome.desktop.screen-time-limits history-enabled false

# mouse & touchpad

if [[ $HOST == 'drifter' ]]; then

  gsettings set org.gnome.desktop.peripherals.touchpad speed 0.25
  gsettings set org.gnome.desktop.peripherals.touchpad tap-to-click true

fi

[[ $HOST =~ ^(player|worker)$ ]] &&
  gsettings set org.gnome.desktop.peripherals.mouse speed -0.75

# keyboard > input sources

gsettings set org.gnome.desktop.input-sources sources "[('xkb', 'pl')]"

# keyboard > keyboard shortcuts

dconf write /org/gnome/mutter/overlay-key "'Super_L'"

DIR='/org/gnome/desktop/wm/keybindings'

for KEY in $(dconf list $DIR/); do
  dconf reset "$DIR"/"$KEY"
done

# keyboard > keyboard shortcuts > navigation

dconf write $DIR/show-desktop "['<Super>d']"

dconf write $DIR/switch-applications '@as []'
dconf write $DIR/switch-applications-backward '@as []'

dconf write $DIR/switch-windows "['<Alt>Tab']"
dconf write $DIR/switch-windows-backward "['<Shift><Alt>Tab']"

dconf write $DIR/cycle-windows "['<Super>Tab']"
dconf write $DIR/cycle-windows-backward "['<Shift><Super>Tab']"

dconf write $DIR/cycle-group "['<Super>Grave']"
dconf write $DIR/cycle-group-backward "['<Shift><Super>Grave']"

dconf write $DIR/switch-group "['<Alt>Grave']"
dconf write $DIR/switch-group-backward "['<Shift><Alt>Grave']"

dconf write $DIR/switch-to-workspace-1 "['<Control><Super>Home']"
dconf write $DIR/switch-to-workspace-left "['<Control><Super>Left']"
dconf write $DIR/switch-to-workspace-right "['<Control><Super>Right']"
dconf write $DIR/switch-to-workspace-last "['<Control><Super>End']"

dconf write $DIR/move-to-workspace-1 "['<Shift><Control><Super>Home']"
dconf write $DIR/move-to-workspace-left "['<Shift><Control><Super>Left']"
dconf write $DIR/move-to-workspace-right "['<Shift><Control><Super>Right']"
dconf write $DIR/move-to-workspace-last "['<Shift><Control><Super>End']"

dconf write $DIR/always-on-top "['<Super>t']"

# keyboard > keyboard shortcuts > screenshots

gsettings set org.gnome.shell.keybindings show-screenshot-ui '[]' # default "['Print']"
gsettings set org.gnome.shell.keybindings show-screen-recording-ui '[]' # default "['<Ctrl><Shift><Alt>R']"

gsettings set org.gnome.shell.keybindings screenshot '[]' # default "['<Shift>Print']"
gsettings set org.gnome.shell.keybindings screenshot-window '[]' # default "['<Alt>Print']"

# keyboard > keyboard shortcuts > system

gsettings set org.gnome.shell.keybindings toggle-overview "['<Super>o']"

# keyboard > keyboard shortcuts > typing

dconf write $DIR/switch-input-source '@as []'
dconf write $DIR/switch-input-source-backward '@as []'

# keyboard > keyboard shortcuts > windows

dconf write $DIR/move-to-center "['<Super><Control>c']"

# keyboard > keyboard shortcuts > custom shortcuts

dconf reset -f /org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/

CUSTOM_KEYBINDINGS=()

add_shortcut() {
  local schema="org.gnome.settings-daemon.plugins.media-keys.custom-keybinding"
  local dir="/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/custom$1/"

  gsettings set "$schema:$dir" 'binding' "$2"
  gsettings set "$schema:$dir" 'name' "$3"
  gsettings set "$schema:$dir" 'command' "$4"

  CUSTOM_KEYBINDINGS+=("'$dir'")
}

add_shortcut 0 '<Control><Super>a' 'audio output' "/home/$USER/code/arch/audio output"
add_shortcut 1 '<Control><Super>m' 'audio input' "/home/$USER/code/arch/audio input"
# add_shortcut 2 'Print' 'screenshot' "/home/$USER/code/arch/screenshot"

[[ $(sudo pacman -Qq voxtype-bin 2> /dev/null) ]] &&
  add_shortcut 3 '<Control><Super>v' 'voxtype' 'voxtype record toggle'

gsettings set \
  org.gnome.settings-daemon.plugins.media-keys custom-keybindings \
  "[$(
    IFS=','
    echo "${CUSTOM_KEYBINDINGS[*]}"
  )]"

# accessibility > seeing

# gsettings set org.gnome.desktop.interface cursor-size 24

# privacy & security > file history & trash

# gsettings set org.gnome.desktop.privacy remember-recent-files false

# system > region & language

dconf reset -f /org/gnome/desktop/app-folders/

gsettings set org.gnome.desktop.app-folders folder-children '[]'

gsettings set org.gnome.system.locale region 'pl_PL.UTF-8'

# app picker

gsettings set org.gnome.shell app-picker-layout '[]'

# dash

set +e

gsettings set org.gnome.shell favorite-apps "[
  'org.gnome.Nautilus.desktop',
  'kitty.desktop',
  'com.mitchellh.ghostty.desktop',
  'com.microsoft.VSCode.desktop',
  'dev.zed.Zed.desktop',
  'brave-origin.desktop',
  $([[ $(sudo pacman -Qq teams-for-linux 2> /dev/null) ]] && echo "'teams-for-linux.desktop',")
  'org.keepassxc.KeePassXC.desktop',
  'tidal-hifi.desktop'
  $([[ $(sudo pacman -Qq steam 2> /dev/null) ]] && echo ",'steam.desktop'")
]"

  # or brave-browser.desktop

set -e

# looking glass

dconf reset -f /org/gnome/shell/command-history/
