import { createSubprocess, execAsync } from "ags/process"
import { createState } from "ags"
import caps from "../capabilities"
import {
  setSyncConnected,
  setSyncPeerCount,
  setPendingChangeRequests,
} from "../state"

interface SyncEvent {
  type: string
  peer?: string
  file?: string
  direction?: string
  error?: string
  id?: string
  from?: string
  device_id?: string
  port?: number
}

const connectedPeers = new Set<string>()
let pendingCRs = 0

// Track last synced file for footer display
export const [lastSyncedFile, setLastSyncedFile] = createState("")
export const [lastSyncTime, setLastSyncTime] = createState("")

function updateState() {
  setSyncConnected(connectedPeers.size > 0)
  setSyncPeerCount(connectedPeers.size)
  setPendingChangeRequests(pendingCRs)
}

// Start daemon subprocess — outputs JSON lines. Only spawned when the plansync
// binary exists on this machine; everything downstream just sees "no peers".
export const syncDaemon = caps.plansync ? createSubprocess(
  { type: "starting" } as SyncEvent,
  ["plansync", "daemon"],
  (line: string) => {
    try {
      const ev: SyncEvent = JSON.parse(line)

      switch (ev.type) {
        case "connected":
          if (ev.peer) connectedPeers.add(ev.peer)
          updateState()
          break
        case "disconnected":
          if (ev.peer) connectedPeers.delete(ev.peer)
          updateState()
          break
        case "paired":
          if (ev.peer) connectedPeers.add(ev.peer)
          updateState()
          break
        case "synced":
          if (ev.file) {
            setLastSyncedFile(ev.file)
            setLastSyncTime(new Date().toLocaleTimeString())
          }
          break
        case "change_request":
          pendingCRs++
          updateState()
          break
        case "file_changed":
          // Local file change detected
          break
        case "conflict":
          // Could notify user
          break
        case "error":
          print(`[plansync] error: ${ev.error}`)
          break
      }

      return ev
    } catch {
      return { type: "parse_error" } as SyncEvent
    }
  },
) : null

// CLI helper — run plansync commands through the daemon's IPC. argv, no
// shell: an invite URI is pasted in by the user.
async function plansyncCmd(args: string[]): Promise<any> {
  try {
    const out = await execAsync(["plansync", ...args])
    return JSON.parse(out.trim())
  } catch (e) {
    print(`[plansync] command failed: ${args.join(" ")} — ${e}`)
    return null
  }
}

export async function generateInvite(role: string = "paired", files?: string[]): Promise<any> {
  const args = ["invite", "--role", role]
  if (files && files.length > 0) args.push("--files", files.join(","))
  return plansyncCmd(args)
}

export async function acceptInvite(uri: string): Promise<any> {
  return plansyncCmd(["accept", uri])
}

export async function getPeers(): Promise<any> {
  return plansyncCmd(["peers"])
}

