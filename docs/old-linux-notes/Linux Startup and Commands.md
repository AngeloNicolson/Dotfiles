---
id: Linux Startup and Commands
aliases: []
tags:
  - #Linux-startup
---

Wacom Configuration Startup Commands

## 1. **Start Commands**

### Wacom:
```bash
start_wacom_single
```

### Mod:
```bash
# Delete any previous pairing
bluetoothctl <<EOF
remove 98:67:2E:A0:41:F4
EOF

# Pair the Mod device
bluetoothctl <<EOF
pair 98:67:2E:A0:41:F4
EOF

#Connect Mod
bluetoothctl <<EOF
connect 98:67:2E:A0:41:F4
EOF
```
### Wallpaper:
```bash
#Dual horizontal screen
start_wallpaper -m horizontal &!
#Dual Vertical screen
start_wallpaper -m vertical &!
```

### Media Player:
```bash
# Play all video's in File

## Music
mpv ~/Code/StudyVideos/MusicVideos/*

##Insperation
mpv ~/Code/StudyVideos/InspirationalVideos/*
```



### Calculator
```bash
qalculate-gtk
```
## 2 . Stop commands: 

### Wacom
```bash
stop_wacom_single

# Disable finger touch
xsetwacom set "Wacom Intuos Pro M Finger touch" Touch off
```
## Color picker
```bash
 set color (grim -g (slurp) -t ppm - | convert - -format "%[hex:u]" info:-)
      echo "Picked color: $color"
```

## Download YouTube videos:
Activate Pip Environment
### Environment
Activate:
```bash
source ~/Code/StudyVideos/yt-dl-env/bin/activate
```
### YouTube downloader:
```bash
# Anything greater than 1080
yt-dlp -f 'bestvideo[height>=1080]+bestaudio/best' ---merge-output-format mp4 --no-playlist --write-info-json --add-metadata --embed-chapters "URL"

# Only 1080
yt-dlp -f 'bestvideo[height=1080]+bestaudio/best' --merge-output-format mp4 --no-playlist --write-info-json --add-metadata --embed-chapters "https://www.youtube.com/watch?v=g_-_kv2G9vA&t=6819s"

# Only 720
yt-dlp -f 'bestvideo[height=720]+bestaudio/best' --merge-output-format mp4 --no-playlist --write-info-json --add-metadata --embed-chapters "https://www.youtube.com/watch?v=3bzUN_0NWLo&list=PL8HoGW-fWz9FmrYxNwaaI-IF3PmLRcPbv"

```

Deactivate:
```bash
deactivate
```

## Ktouch Typing practice
```bash
 ktouch &! disown
```


## Open images:

### Eye of GNOME (eog)

#### Open Image
```bash
eog "ImageName" &! exit

# Or to leave terminal open like in tmux
eog "ImageName" &!
```

### Geeqie
#### Open Image
```bash
geeqie "ImageName" &! exit

# Or to leave terminal open like in tmux
geeqie "ImageName" &!
```

## Zipping files
```shell
Single file to Zip
zip "archive name.zip" "file with spaces.pdf"

# Multiple files in one zip
zip [desired-zip-file-name].zip [file1] [file2] ...

```

## Massey Programs

```bash
# Open octave for Algebra course
octave --gui

# Circuit builder Delete this shit when done
env DISPLAY=:1 GDK_BACKEND=x11 ./diglog
```
