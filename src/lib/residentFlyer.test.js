import { describe, it, expect } from 'vitest'
import { residentFlyerHtml } from './residentFlyer'

const base = { building: { name: 'הרצל 5', residents_room: true }, code: 'abc123def4' }

describe('residentFlyerHtml', () => {
  for (const landscape of [false, true]) {
    it(`fills the building's own details (${landscape ? 'landscape' : 'portrait'})`, () => {
      const html = residentFlyerHtml({ ...base, landscape })
      expect(html).toContain('הרצל 5')
      expect(html).toContain('>app.vaad1.co.il/b/abc123def4<')
      expect(html).toContain('חדר הדיירים')
      expect(html).not.toContain('%%')
    })
  }

  it('leaves out the residents room where the building has none', () => {
    const html = residentFlyerHtml({ ...base, building: { name: 'הרצל 5', residents_room: false } })
    expect(html).not.toContain('חדר הדיירים')
    expect(html).not.toContain('%%')
  })

  it('escapes the building name', () => {
    const html = residentFlyerHtml({ ...base, building: { name: '<img src=x> $& "א"' } })
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;img src=x&gt; $&amp; &quot;א&quot;')
  })
})
