import { type NextRequest, NextResponse } from 'next/server'

// Content-Security-Policy for the pages (docs/design.md 約定 G): the former SPA's policy, plus a per-request nonce
// for Next.js's own inline bootstrap scripts ('strict-dynamic' lets them load the page chunks). No inline script
// of ours, no external origins. Caddy keeps the same policy as a fallback for responses that don't set one.
/**
 * Old URLs → where that content lives now (docs/design.md 約定 H), so bookmarks and the links in old notifications
 * and guides keep working. The page's own query parameters come along (/reports/gpu-monthly?month= →
 * /hosts?tab=stats&month=). 使用量 (/usage and its tabs) moved into 主機 (cards, table, 使用統計) and the host pages;
 * the host page's tabs became sections of one page (#gpu, #users, #disk).
 */
const SIMPLE: Record<string, [string, string | null]> = {
  '/gpus': ['/hosts', null],
  '/disk': ['/hosts', null],
  '/reports/gpu-monthly': ['/hosts', 'stats'],
  '/calendar': ['/announcements', 'calendar'],
  '/health': ['/admin/hosts', null],
  '/guide': ['/help', null],
  '/request': ['/apply', null],
  '/admin/accounts': ['/admin/people', 'accounts'],
  '/admin/jobs': ['/admin/ops', 'jobs'],
  '/admin/announcements': ['/admin/ops', 'announcements'],
  '/admin/guide': ['/admin/ops', 'guide'],
  '/admin/audit': ['/admin/ops', 'audit'],
  '/admin/power': ['/admin/hosts', null], // remote power control was removed
}
const HOST_TAB: Record<string, string> = { overview: 'spec', gpu: 'gpu', users: 'users', disk: 'disk' }

/** Where an old URL lives now; null when it didn't move. */
export function movedTo(pathname: string, search: URLSearchParams): string | null {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  const q = new URLSearchParams(search)
  const at = (to: string, tab: string | null) => {
    if (tab) q.set('tab', tab)
    else q.delete('tab')
    const qs = q.toString()
    return qs ? `${to}?${qs}` : to
  }
  if (path === '/usage') {
    const monthly = q.get('tab') === 'monthly'
    if (q.get('idle') === '1') q.set('free', '1') // 只看閒置 → 只看有空 GPU
    q.delete('idle')
    q.delete('q')
    return at('/hosts', monthly ? 'stats' : null)
  }
  if (path === '/gpus' && q.get('idle') === '1') {
    q.delete('idle')
    q.set('free', '1')
  }
  if (path === '/admin/hosts') return q.has('tab') ? at('/admin/hosts', null) : null // 主機／健康 are one page now
  const host = /^\/hosts\/([^/]+)$/.exec(path)
  if (host && q.has('tab')) {
    const section = HOST_TAB[q.get('tab')!]
    q.delete('tab')
    const qs = q.toString()
    return `${path}${qs ? `?${qs}` : ''}${section ? `#${section}` : ''}`
  }
  const target = SIMPLE[path]
  if (!target) return null
  if (path === '/admin/accounts' && q.has('tab')) q.set('view', q.get('tab')!) // the old sub-tab (all, drift…) is ?view=
  return at(target[0], target[1])
}

export function proxy(request: NextRequest) {
  const moved = movedTo(request.nextUrl.pathname, request.nextUrl.searchParams)
  if (moved) return NextResponse.redirect(new URL(moved, request.url), 307)
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64')
  const dev = process.env.NODE_ENV === 'development'
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    "img-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ')
  const requestHeaders = new Headers(request.headers)
  requestHeaders.set('x-nonce', nonce)
  requestHeaders.set('content-security-policy', csp)
  const response = NextResponse.next({ request: { headers: requestHeaders } })
  response.headers.set('content-security-policy', csp)
  return response
}

export const config = {
  // pages only: the API, the auth redirects and static files set their own headers
  matcher: [
    {
      source: '/((?!api/|login$|auth/|_next/static|_next/image|favicon\\.svg|apple-touch-icon\\.png|icon-|manifest\\.webmanifest).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
}
