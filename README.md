# Quick Guide

**I'm writing this primarily for myself to keep track of all the main points on installing and using my configs.**

## Gallery

![Herdr](https://github.com/tokyohardrock/dotfiles/blob/main/media/1.png)
![Herdr](https://github.com/tokyohardrock/dotfiles/blob/main/media/2.png)
![Zed](https://github.com/tokyohardrock/dotfiles/blob/main/media/3.png)

## Starship Prompt

- Just copy starship.toml to ```~/.config``` directory after installation.

## Zed

- Copy ```settings.json``` to ```~/.config/zed/settings.json```
- Copy ```graphite-dark.json``` to ```~/.config/zed/themes/```

## Herdr

- Copy the entire contents of the ```herdr-app``` directory to ```~/.config/herdr-app/```

---

**Custom Herdr features**
- ```Ctrl+Shift+E``` to open a file explorer
- ```Alt+Right``` or just ```LMB``` to focus on file explorer like on a default pane
- ```Up/Down``` to navigate through files and directories, ```Enter``` to expand a directory
- ```Ctrl+Up/Down``` to scroll the tree/file
- ```Shift+Ctrl+C``` to copy selected directory/file name or path
- ```Ctrl+Shift+F``` to find text in a file
- ```Esc``` to exit the file content view

## GNOME Extensions

First install pipx:
```
sudo apt install pipx
```
Then make install script runnable:
```
chmod +x install.sh
```
Then install:
```
./install.sh
```
