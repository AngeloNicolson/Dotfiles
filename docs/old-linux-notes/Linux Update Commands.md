---
id: Linux Update Commands
aliases: []
tags: []
---

### Discord:
```bash
sudo pacman -S --needed discord
```
### Restore:
```bash
# Extract the backup archive
cd ~ && tar -xzvf AngelSystemBackup_2025-04-21.tar.gz

# Restore dotfiles and config folders
rsync -aAXv ~/SystemBackup/dotfiles/ ~/

# Restore personal data (excluding Downloads, dev junk, etc.)
rsync -aAXv ~/SystemBackup/home_data/ ~/

# Reinstall all previously installed packages
sudo pacman -S --needed - < ~/SystemBackup/pkglist.txt
```
