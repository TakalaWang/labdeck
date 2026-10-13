import { useEffect } from 'react'

import { useSession } from '@/lib/session'

/**
 * Sets document.title as "<title> · <site name>" (unless `enabled` is false). Next.js writes the layout's metadata
 * title back after a client navigation finishes, possibly after this effect ran; the page's title is kept while
 * the page is mounted.
 */
export function useDocumentTitle(title: string | undefined, enabled = true) {
  const { data } = useSession()
  const site = data?.site.name
  useEffect(() => {
    if (!enabled) return
    const want = [title, site].filter(Boolean).join(' · ')
    const apply = () => {
      if (document.title !== want) document.title = want
    }
    apply()
    const mo = new MutationObserver(apply)
    mo.observe(document.head, { subtree: true, childList: true, characterData: true })
    return () => mo.disconnect()
  }, [title, site, enabled])
}
