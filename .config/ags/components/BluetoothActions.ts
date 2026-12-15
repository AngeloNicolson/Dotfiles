// Bluetooth device actions shared by the Bluetooth manager (BluetoothWindow):
// listing/sorting, connect, forget, scan and re-pair. BlueZ calls go through
// ../bluez so none of them block the shell.
import Bluetooth from "gi://AstalBluetooth"
import { execAsync } from "ags/process"
import {
  setAdapterProp, startDiscovery, stopDiscovery, removeDevice,
  connectDevice, disconnectDevice, bluezError,
} from "../bluez"

// Devices with no name (bare addresses) are ambient BLE noise during a scan;
// only paired ones are worth listing without a name.
export function listable(dev: Bluetooth.Device): boolean {
  return dev.paired || !!dev.name
}

export function deviceSortKey(dev: Bluetooth.Device): number {
  if (dev.connected) return 0
  if (dev.paired) return 1
  return 2
}

export function deviceStatus(dev: Bluetooth.Device): string {
  if (dev.connecting) return "LINKING…"
  if (dev.connected) {
    const b = dev.battery_percentage
    return b > 0 ? `◆ ${Math.round(b * 100)}%` : "◆ LINK"
  }
  return dev.paired ? "PAIRED" : "NEW"
}

export function deviceClass(dev: Bluetooth.Device): string {
  if (dev.connected) return "connected"
  if (dev.connecting) return "connecting"
  return ""
}

export type Notice = (text: string, clearAfterMs?: number) => void
const noNotice: Notice = () => {}

// Connect / disconnect a paired device, or pair+trust+connect a new one.
// Every BlueZ call is async (see bluez.ts) so the shell never stalls on it.
export function toggleDevice(
  dev: Bluetooth.Device,
  adapter: Bluetooth.Adapter,
  onError: (msg: string) => void = () => {},
  onInfo: Notice = noNotice,
) {
  const name = (dev.alias || dev.name || dev.address).substring(0, 20).toUpperCase()
  const run = async () => {
    // BlueZ misbehaves when connecting mid-discovery
    await stopDiscovery(adapter).catch(() => {})

    if (dev.connected) {
      try { await disconnectDevice(dev) } catch (e) {
        console.error("BT disconnect failed:", e)
        onError(`DISCONNECT FAILED: ${bluezError(e)}`)
      }
    } else if (dev.paired) {
      try { await connectDevice(dev) } catch (e) {
        console.error("BT connect failed:", e)
        const msg = bluezError(e)
        // Link key rejected — usually re-paired on the Windows dual-boot or reset.
        onError(/key-missing|Permission denied/i.test(msg)
          ? "PAIRING KEY STALE — HIT RE-PAIR 󰑐"
          : `CONNECT FAILED: ${msg}`)
      }
    } else {
      // bluetoothctl brings its own agent, which unpaired devices need.
      // BlueZ gives the device ~30s to answer, so say what we're waiting on.
      onInfo(`PAIRING ${name}… HOLD AN EARBUD 3S UNTIL "READY TO PAIR"`)
      const addr = dev.address
      try {
        // bluetoothctl reports failures on stdout; execAsync only rejects with
        // stderr, so send everything there or the notice reads "PAIR FAILED: ".
        await execAsync(["bash", "-c",
          `exec 1>&2; bluetoothctl pair ${addr} && bluetoothctl trust ${addr}; bluetoothctl connect ${addr}`,
        ])
        onInfo(`${name} READY`, 4000)
      } catch (e) {
        console.error("BT pair/connect failed:", e)
        const msg = bluezError(e)
        onError(/Authentication|not available|ConnectionAttemptFailed|Page Timeout/i.test(msg)
          ? "PAIR REFUSED — PUT HEADSET IN PAIRING MODE, THEN SCAN"
          : `PAIR FAILED: ${msg}`)
      }
    }
  }
  run().catch((e) => onError(`FAILED: ${bluezError(e)}`))
}

export async function forgetDevice(dev: Bluetooth.Device, adapter: Bluetooth.Adapter): Promise<void> {
  await stopDiscovery(adapter).catch(() => {})
  try { await removeDevice(adapter, dev) } catch (e) {
    console.error("BT forget failed:", e)
    throw e
  }
}

// Flip the radio / scan without blocking the main loop; errors go to onError.
export function toggleScan(adapter: Bluetooth.Adapter, onError: (msg: string) => void = () => {}) {
  const run = async () => {
    if (!adapter.powered) {
      await setAdapterProp(adapter, "Powered", true)
      return startDiscovery(adapter)
    }
    return adapter.discovering ? stopDiscovery(adapter) : startDiscovery(adapter)
  }
  run().catch((e) => { console.error("BT scan toggle failed:", e); onError(`SCAN FAILED: ${bluezError(e)}`) })
}

// Pair/trust retry loop: the device only becomes pairable once the user puts
// it in pairing mode and discovery finds it again, so poll for ~90s.
export const REPAIR_SCRIPT = `
addr="$1"
for _ in $(seq 1 18); do
  bluetoothctl pair "$addr" && bluetoothctl trust "$addr" && exit 0
  sleep 5
done
exit 1`

// Forget the bond on our side, rediscover, and pair fresh. Fixes the
// "br-connection-key-missing" state a headset lands in after being paired
// on another OS sharing this adapter (dual-boot).
let repairing = false
export async function repairDevice(
  dev: Bluetooth.Device,
  adapter: Bluetooth.Adapter,
  setNotice: Notice,
) {
  if (repairing) return
  repairing = true
  const addr = dev.address
  const name = (dev.alias || dev.name || addr).substring(0, 20).toUpperCase()
  try {
    setNotice(`PUT ${name} IN PAIRING MODE… (HOLD AN EARBUD 3S)`)
    await forgetDevice(dev, adapter)
    await setAdapterProp(adapter, "Pairable", true).catch(() => {})
    await startDiscovery(adapter).catch((e) => console.error("BT discovery failed:", e))
    await execAsync(["bash", "-c", REPAIR_SCRIPT, "repair", addr])
    // BlueZ misbehaves when connecting mid-discovery
    await stopDiscovery(adapter).catch(() => {})
    setNotice(`PAIRED ${name} — LINKING…`)
    await execAsync(["bluetoothctl", "connect", addr])
    setNotice(`${name} READY`, 4000)
  } catch (e) {
    console.error("BT re-pair failed:", e)
    stopDiscovery(adapter).catch(() => {})
    setNotice(`RE-PAIR FAILED — ${name} NOT IN PAIRING MODE? SCAN + PAIR WHEN IT IS`, 10000)
  } finally {
    repairing = false
  }
}
