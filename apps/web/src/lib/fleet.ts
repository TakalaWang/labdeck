import type { DotState } from '@/components/status'
import type { Gpu, GpuBoard, GpuHost, Host } from '@/lib/types'

/** One host of the 主機 page: the inventory row joined with its cards on the GPU board. */
export type FleetHost = {
  host: Host
  zone: string
  state: DotState
  /** cards reporting now ([] while offline, nvidia-smi failing or not monitored) */
  gpus: Gpu[]
  /** cards the host should have (collected facts, or the board when that is larger) */
  gpuTotal: number
  free: number
  busy: number
  /** the GPU board's view of this host (null = not on the board: no GPU, not monitored) */
  board: GpuHost | null
  /** users with a process on any card, most GPU memory first */
  gpuUsers: string[]
}

export const shortModel = (n: string) => n.replace(/^NVIDIA\s+/i, '').replace(/^GeForce\s+/i, '')

export function dotState(h: Host): DotState {
  const s = h.status
  return !s || s.up === null ? 'unknown' : s.up ? 'up' : 'down'
}

/** Users on one card, most memory first, with their processes. */
export function gpuUsers(g: Gpu): { user: string; mem: number; procs: string[] }[] {
  const m = new Map<string, { mem: number; procs: string[] }>()
  for (const p of g.processes) {
    const u = m.get(p.user) ?? { mem: 0, procs: [] }
    u.mem += p.mem_bytes
    u.procs.push(p.comm)
    m.set(p.user, u)
  }
  return [...m.entries()].map(([user, v]) => ({ user, ...v })).sort((a, b) => b.mem - a.mem)
}

export function fleet(hosts: Host[], board: GpuBoard | undefined): FleetHost[] {
  const byHost = new Map((board?.hosts ?? []).map((h) => [h.host, h]))
  return hosts.map((host) => {
    const b = byHost.get(host.name) ?? null
    const gpus = b && b.up ? b.gpus : []
    const users = new Map<string, number>()
    for (const g of gpus) for (const p of g.processes) users.set(p.user, (users.get(p.user) ?? 0) + p.mem_bytes)
    const free = gpus.filter((g) => g.idle).length
    return {
      host,
      zone: host.group,
      state: dotState(host),
      gpus,
      gpuTotal: Math.max(host.gpu_count ?? host.gpu_pci_count ?? 0, gpus.length),
      free,
      busy: gpus.length - free,
      board: b,
      gpuUsers: [...users.entries()].sort((x, y) => y[1] - x[1]).map(([u]) => u),
    }
  })
}

/** Zones (host groups) in name order, each with its hosts. */
export function byZone<T extends { zone: string }>(rows: T[]): [string, T[]][] {
  const m = new Map<string, T[]>()
  for (const r of rows) m.set(r.zone, [...(m.get(r.zone) ?? []), r])
  return [...m.entries()].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
}
