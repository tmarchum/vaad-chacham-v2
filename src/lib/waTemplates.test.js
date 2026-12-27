import { describe, it, expect } from 'vitest'
import { templateComponents, templateProblems } from '../../supabase/functions/_shared/waTemplates.js'

const tpl = {
  key: 'committee_issue_update', meta_name: 'vaad1_committee_issue_update2', category: 'UTILITY',
  body: 'שלום {{1}}, עדכון ב{{2}}.', variables: ['שם', 'בניין'], example: ['משפחת כהן', 'הרצל\n10'],
}

describe('waTemplates', () => {
  it('passes a well-formed template', () => {
    expect(templateProblems({ ...tpl, example: ['משפחת כהן', 'הרצל 10'] })).toEqual([])
  })
  it('stops wording Meta rejects on sight', () => {
    expect(templateProblems({ ...tpl, body: '{{1}} {{2}}' })).toHaveLength(4)
    expect(templateProblems({ ...tpl, meta_name: 'Bad Name', example: [] })).toHaveLength(2)
  })
  it('sends the body with clean examples, and buttons only where they belong', () => {
    expect(templateComponents(tpl)).toEqual([
      { type: 'BODY', text: tpl.body, example: { body_text: [['משפחת כהן', 'הרצל 10']] } },
    ])
    expect(templateComponents({ ...tpl, key: 'committee_issue_reminder' })[1].buttons.map((b) => b.text)).toEqual(['טופל', 'עדיין בטיפול'])
  })
})
