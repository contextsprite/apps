# Sprite on a desktop

## Installing

The packages are on the repository's Releases page, under "Sprite desktop".

- **Any Linux:** `Sprite_<version>_amd64.AppImage`. Make it executable (`chmod +x`) and run it.
  It carries what it needs except FUSE, which most systems have.
- **Debian, Ubuntu:** `sudo apt install ./Sprite_<version>_amd64.deb`
- **Fedora, openSUSE:** `sudo dnf install ./Sprite-<version>-1.x86_64.rpm`
- **A Mac (Apple silicon or Intel, macOS 12 or later):** open `Sprite_<version>_universal.dmg`
  and drag Sprite to Applications.

On Linux the app keeps its keys in the desktop's keyring (GNOME Keyring, KWallet or
KeePassXC, over the Secret Service). With no keyring running it still works, and asks to
be joined again each time it starts. On a Mac the keys are in the login keychain.

The deb and rpm put the program at `/usr/bin/sprite-desktop`, which is the command the
capture keys below call. With the AppImage, link it under that name somewhere on your
PATH, for example `ln -s ~/Applications/Sprite_<version>_amd64.AppImage ~/.local/bin/sprite-desktop`.

### Building the packages yourself

```
cd desktop
npx @tauri-apps/cli@2 build                      # Linux: AppImage, deb and rpm
npx @tauri-apps/cli@2 build --target universal-apple-darwin   # a Mac: app and dmg
```

They are written under `target/release/bundle/`. A release is built by
`.github/workflows/desktop.yml` from a tag `desktop-vX.Y.Z`, into a draft release.

## Capture from anywhere

With the app running, `sprite-desktop capture note` or `sprite-desktop capture task`
opens a small window at once. Write, press Ctrl+Enter, and it is saved on the box and
the window closes. Escape closes the window without saving. A task is saved as a note
whose lines are boxes to tick, one for each line written.

If the app is not running, the command starts it with its own window hidden, opens
the capture window, and the app stays running. `sprite-desktop` with no arguments
brings the app's own window up.

If the save fails, the text stays in the window with the reason. If it was kept on
this desktop but the box could not be reached, Ctrl+Enter tries again, and it is not
written twice.

### Hyprland

Bind the keys yourself, for example in `~/.config/hypr/bindings.conf` (pick your own keys):

```
bindd = SUPER ALT, N, Sprite note, exec, sprite-desktop capture note
bindd = SUPER ALT, T, Sprite task, exec, sprite-desktop capture task
```

The capture window asks for a fixed size, so Hyprland floats it in the middle without
a rule. To be sure of it, match its title:

```
windowrule = match:title ^(Sprite capture)$, float on, center on, size 520 230
```

On a Hyprland older than 0.53 the same rule is written:

```
windowrulev2 = float, title:^(Sprite capture)$
windowrulev2 = center, title:^(Sprite capture)$
```

### macOS

macOS binds no keys to commands, so the app can register two shortcuts that work from
any app. They are off by default. To switch them on, make an empty file `capture-keys`
in the app's folder (`~/.local/share/sprite-desktop`, or `$SPRITE_DESKTOP_DIR`) and
start the app again:

- Ctrl+Option+N: a note
- Ctrl+Option+T: a task

To use other keys, name them in the file, one line each:

```
note Cmd+Shift+J
task Cmd+Shift+K
```

Remove the file to switch them off.

### For trying things out

- `SPRITE_DESKTOP_SOCKET=/some/path.sock`: another socket for the hand-over between
  starts, so a second app can run beside the real one. The usual one is
  `$XDG_RUNTIME_DIR/sprite-desktop/capture.sock`, readable only by you.
