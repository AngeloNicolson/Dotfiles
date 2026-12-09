# OpenTabletDriver: Installation and Auto-Start Setup

Follow these steps to install **OpenTabletDriver** and configure it to start automatically.

---

## Installation Instructions

1. **Install OpenTabletDriver**:
   If you don't already have OpenTabletDriver installed, use the AUR helper `yay` or similar:
   ```bash
   yay -S opentabletdriver
   ```

2. Run the following commands in a terminal    
    ```bash
     # Regenerate initramfs
     sudo mkinitcpio -P
     # Unload kernel modules
     sudo rmmod wacom hid_uclogic
    ```

3. **Enable OpenTabletDriver Service**:
   Ensure the user service is enabled:
   ```bash
   systemctl --user enable opentabletdriver.service
   ```

4. **Start OpenTabletDriver Service**:
   Start the service manually to verify it works:
   ```bash
   systemctl --user start opentabletdriver.service
   ```

5. **Verify Installation**:
   Check if the service is running:
   ```bash
   systemctl --user status opentabletdriver
   ```

   Look for `active (running)` in the output.

---

## Configuring OpenTabletDriver to Start on Boot

### Option 1: Add to Hyprland Configuration

1. **Edit Hyprland configuration file**:
   ```bash
   nano ~/.config/hypr/hyprland.conf
   ```

2. **Add this line** at the end of the file:
   ```bash
   exec-once = systemctl --user start opentabletdriver.service
   ```

3. Save and exit the file.

4. **Restart Hyprland**:
   ```bash
   hyprctl dispatch exit
   ```

5. Verify the service is running:
   ```bash
   systemctl --user status opentabletdriver
   ```

---

### Option 2: Add to Fish Shell Configuration

1. **Edit the Fish shell configuration file**:
   ```bash
   nano ~/.config/fish/config.fish
   ```

2. **Add the following line**:
   ```bash
   systemctl --user start opentabletdriver.service
   ```

3. Save and exit the file.

4. **Log out and log back in**, then verify the service is running:
   ```bash
   systemctl --user status opentabletdriver
   ```

---

## Post-Setup Testing

1. **Reboot the system** or restart the Hyprland session:
   ```bash
   reboot
   ```

2. **Verify that OpenTabletDriver starts automatically**:
   ```bash
   systemctl --user status opentabletdriver
   ```