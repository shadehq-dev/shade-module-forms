import type { TreeNode } from '@shadestack/plugin-website/sdk'
import { bound, call, each, el, formula, introHead, kw, labelledField, literal, not, num, on, outcomes, path, px, radius, rem, routeCall, show, sides, stack, style, t, themeControl, themeIntroStyles, v, when, words } from '@shadestack/plugin-website/sdk'
import { FORMS_SOURCE } from './sources.ts'

/*
 * The Form starter this plugin gives the website editor (SHADE decisions 0012 and 0012 point 26): an admin adds it once
 * per form, picked from the published forms (`pick`); the website plugin fills the chosen form into its `form`
 * property, a data source (`forms.forms` with that form), so the page shows the form as it is published in the page's
 * language and the fields are drawn on the server, without scripts. Sending posts the form's controls by field key to
 * `POST /submit` with the honeypot, how long it was open and the consent text the visitor saw.
 *
 * Fields: a label above each control (never a placeholder), its purpose as `autocomplete` (WCAG 1.3.5), a radio
 * group as a fieldset named by its legend, a checkbox inside its label. Its texts are keys in the plugin's locale files
 * (`t('starters.form.…')`); it styles itself with the theme's variables.
 */

const route = routeCall('forms')

/** A field of `kind` (a formula), from the loop's `field`. */
const isKind = (...kinds: string[]) => formula(kinds.map(kind => `field.kind == '${kind}'`).join(' || '))

/** The control's own attributes: its name (the field's key), whether it is required, and its purpose. */
const own = { name: bound(path('field', 'key')), required: bound(path('field', 'required')) }

/** A field's help text, when it has one. */
const help = (id: string): TreeNode => when(`${id}-help-if`, not(call('isEmpty', path('field', 'help'))), [el(`${id}-help`, 'small', [show(`${id}-help-text`, path('field', 'help'))])])

/** A one-line field of these kinds, its input of `type` (a number as text, so a comma is fine). */
const line = (id: string, kinds: string[], type: string): TreeNode => when(`${id}-if`, isKind(...kinds), [
  el(id, 'label', [
    el(`${id}-words`, 'span', [show(`${id}-text`, path('field', 'label'))]),
    el(`${id}-control`, 'input', [], { ...own, type: literal(type), autocomplete: bound(path('field', 'autocomplete')), ...(type === 'date' ? {} : { maxlength: literal(500) }) }),
    help(id)
  ])
])

/** The controls, one per kind, for the loop's `field`. */
const controls: TreeNode[] = [
  line('form-text', ['text', 'number'], 'text'),
  line('form-email', ['email'], 'email'),
  line('form-phone', ['phone'], 'tel'),
  line('form-date', ['date'], 'date'),
  when('form-long-if', isKind('textarea'), [
    el('form-long', 'label', [
      el('form-long-words', 'span', [show('form-long-text', path('field', 'label'))]),
      el('form-long-control', 'textarea', [], { ...own, rows: literal(5), maxlength: literal(10_000), autocomplete: bound(path('field', 'autocomplete')) }),
      help('form-long')
    ])
  ]),
  when('form-list-if', isKind('select'), [
    el('form-list', 'label', [
      el('form-list-words', 'span', [show('form-list-text', path('field', 'label'))]),
      el('form-list-control', 'select', [
        el('form-list-none', 'option', [words('form-list-none-text', t('starters.form.choose'))], { value: literal('') }),
        each('form-list-choices', path('field', 'choices'), 'choice', formula('choice.key ?? \'\''), [
          el('form-list-choice', 'option', [show('form-list-choice-text', path('choice', 'label'))], { value: bound(path('choice', 'key')) })
        ])
      ], own),
      help('form-list')
    ])
  ]),
  // Radio buttons: a fieldset named by its legend, one label around each button. Arrow keys move between them, the
  // browser's own; the first one carries `required`, which holds for the whole group.
  when('form-buttons-if', isKind('radio'), [
    el('form-buttons', 'fieldset', [
      el('form-buttons-legend', 'legend', [show('form-buttons-text', path('field', 'label'))]),
      { ...each('form-buttons-choices', path('field', 'choices'), 'choice', formula('choice.key ?? \'\''), [
        el('form-buttons-choice', 'label', [
          el('form-buttons-control', 'input', [], { type: literal('radio'), name: bound(path('field', 'key')), value: bound(path('choice', 'key')), required: bound(formula('field.required && index == 0')) }),
          el('form-buttons-choice-words', 'span', [show('form-buttons-choice-text', path('choice', 'label'))])
        ])
      ]), index: 'index' } as TreeNode,
      help('form-buttons')
    ])
  ]),
  when('form-check-if', isKind('checkbox'), [
    el('form-check', 'label', [
      el('form-check-control', 'input', [], { ...own, type: literal('checkbox') }),
      el('form-check-words', 'span', [show('form-check-text', path('field', 'label')), help('form-check')])
    ])
  ])
]

/** The Form starter: a form of this plugin, picked when an admin adds it. */
const form = {
  name: 'forms-form',
  label: t('starters.form.label'),
  description: t('starters.form.description'),
  pick: { source: FORMS_SOURCE, parameter: 'form', prop: 'form', label: t('starters.form.pick') },
  component: {
    tree: {
      version: 2,
      nodes: [{
        id: 'form-island',
        type: 'island',
        render: 'client',
        state: { sent: { type: 'text', initial: literal('') } },
        children: [el('form-root', 'div', [
          introHead('form'),
          each('form-each', path('props', 'form'), 'form', path('form', 'id'), [
            el('form-form', 'form', [
              // What the route needs beside the fields: which form, and the page's language for the messages.
              el('form-id', 'input', [], { type: literal('hidden'), name: literal('form'), value: bound(path('form', 'id')) }),
              el('form-language', 'input', [], { type: literal('hidden'), name: literal('language'), value: bound(path('page', 'language')) }),
              each('form-fields', path('form', 'fields'), 'field', formula('field.key ?? \'\''), controls),
              // People leave it empty; what a bot fills in is dropped quietly (the plugin's `submitForm`).
              el('form-honeypot', 'div', [labelledField('form-website', t('starters.form.website'), el('form-website-control', 'input', [], { name: literal('website'), tabindex: literal(-1), autocomplete: literal('off') }))]),
              // When the form asks for it: its own text, which is kept with the submission.
              when('form-consent-if', not(call('isEmpty', path('form', 'consent'))), [
                el('form-consent', 'label', [
                  el('form-consent-control', 'input', [], { type: literal('checkbox'), name: literal('consent'), required: literal(true) }),
                  el('form-consent-words', 'span', [show('form-consent-text', path('form', 'consent'))])
                ])
              ]),
              el('form-submit', 'button', [show('form-submit-text', path('form', 'submitLabel'))], { type: literal('submit') }),
              outcomes('form-status', 'sent', {
                sending: t('starters.form.outcomes.sending'),
                done: path('form', 'successMessage'),
                refused: t('starters.form.outcomes.refused'),
                busy: t('starters.form.outcomes.busy'),
                failed: t('starters.form.outcomes.failed')
              })
              // The page it is on, for the inbox's "Sent from" (kept only when the page has an address on the site), and
              // the answer to the plugin's proof-of-work challenge, which the browser works out before it sends (FO7).
            ], undefined, [on('submit', route('POST', '/submit', { form: true, challenge: true, body: { pageId: path('page', 'id') }, status: 'sent' }))])
          ])
        ])]
      }]
    },
    props: {
      headline: { type: 'text', label: t('starters.form.props.headline') },
      intro: { type: 'text', label: t('starters.form.props.intro') },
      form: { type: 'source', source: FORMS_SOURCE, label: t('starters.form.props.form') }
    },
    // What a page shows above the form until an admin changes it (a heading is never empty on a published page).
    defaults: {
      headline: t('starters.form.defaults.headline'),
      intro: t('starters.form.defaults.intro')
    }
  },
  local: {
    ...themeIntroStyles('form'),
    'form-root': style({ ...stack('space-6'), 'max-width': rem(40) }),
    'form-form': style(stack('space-4')),
    ...Object.fromEntries(['form-text', 'form-email', 'form-phone', 'form-date'].flatMap(id => [[id, style(stack('space-1'))], [`${id}-control`, style(themeControl())]])),
    'form-long': style(stack('space-1')),
    'form-long-control': style(themeControl()),
    'form-list': style(stack('space-1')),
    'form-list-control': style(themeControl()),
    'form-buttons': style({ ...stack('space-2'), ...sides('padding', px(0)), ...sides('margin', px(0)), 'border-top-width': px(0), 'border-right-width': px(0), 'border-bottom-width': px(0), 'border-left-width': px(0) }),
    'form-buttons-legend': style({ ...sides('padding', px(0)), 'margin-bottom': v('space-1') }),
    'form-buttons-choice': style({ 'display': kw('flex'), 'align-items': kw('center'), 'column-gap': v('space-2') }),
    'form-check': style({ 'display': kw('flex'), 'align-items': kw('start'), 'column-gap': v('space-2') }),
    'form-honeypot': style({ display: kw('none') }),
    'form-consent': style({ 'display': kw('flex'), 'align-items': kw('start'), 'column-gap': v('space-2') }),
    'form-submit': style({ 'justify-self': kw('start'), ...sides('padding', v('space-3'), v('space-6')), ...radius(v('radius')), 'background-color': v('color-primary'), 'color': v('color-primary-contrast'), 'font-weight': num(600) }),
    'form-status': style({ 'font-weight': num(600) })
  },
  classes: []
}

export const STARTERS = [form]
