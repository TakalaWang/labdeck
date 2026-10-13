'use client'

import { RequireIdentity } from '@/components/layout/guards'
import View from '@/views/apply'

export default function Page() {
  return (
    <RequireIdentity>
      <View />
    </RequireIdentity>
  )
}
