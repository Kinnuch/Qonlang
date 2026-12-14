<script lang="ts">
  import { t } from '$lib/i18n/index.svelte'
  import type { SoundChainGraph } from '$lib/engine/sca/soundChain'

  import { revertReplacements } from '$lib/engine/sca/parse'

  type Edge = SoundChainGraph['edges'][number]
  type Group = 'lookupConsonants' | 'lookupVowels' | 'lookupOther' | 'lookupZero'
  type Row = { sound: string | null; branches: Edge[] }
  let {
    comparison,
    selected,
    classes,
    replacements = [],
    onselectedge
  }: {
    comparison: SoundChainGraph
    selected?: string
    classes?: ReadonlyMap<string, readonly string[]>
    replacements?: [string, string][]
    onselectedge?: (edge: Edge) => void
  } = $props()

  const vowels = $derived(
    new Set(classes?.get('V')?.map((s) => revertReplacements(s, replacements)))
  )
  const consonants = $derived(
    new Set(classes?.get('C')?.map((s) => revertReplacements(s, replacements)))
  )
  const categorized = $derived(vowels.size > 0 || consonants.size > 0)

  function groupOf(sound: string | null): Group {
    if (sound === null) return 'lookupZero'
    if (vowels.has(sound) && !consonants.has(sound)) return 'lookupVowels'
    if (consonants.has(sound) && !vowels.has(sound)) return 'lookupConsonants'
    return 'lookupOther'
  }

  function groupRows(edges: Edge[], reverse: boolean): [Group, Row[]][] {
    const bySound = new Map<string | null, Edge[]>()
    for (const edge of edges) {
      const sound = reverse ? edge.to : edge.from
      const branches = bySound.get(sound)
      if (branches) branches.push(edge)
      else bySound.set(sound, [edge])
    }
    const groups: Record<Group, Row[]> = {
      lookupConsonants: [],
      lookupVowels: [],
      lookupOther: [],
      lookupZero: []
    }
    for (const [sound, branches] of bySound) groups[groupOf(sound)].push({ sound, branches })
    return Object.entries(groups).filter(([, rows]) => rows.length) as [Group, Row[]][]
  }

  function explain(edge: Edge): string {
    const paths = new Set<string>()
    for (const item of edge.evidence) {
      const conditions = item.rules
        .map((rule) => {
          const env =
            rule.branch === 'otherwise'
              ? t('soundChanges.lookupElse', { env: rule.context || rule.raw })
              : rule.context
          return [rule.comment, env].filter(Boolean).join(' · ')
        })
        .filter(Boolean)
      if (conditions.length) paths.add(conditions.join(' → '))
      else if (item.rules.length) paths.add(item.rules.map((rule) => rule.raw).join(' → '))
      else if (edge.from === edge.to) {
        const missed =
          item.retainedRules?.flatMap((rule) =>
            rule.context ? [t('soundChanges.lookupElse', { env: rule.context })] : []
          ) ?? []
        paths.add([t('soundChanges.lookupRetained'), ...new Set(missed)].join(' · '))
      }
    }
    return [...paths].join(' / ')
  }

  const tables = $derived([
    {
      direction: 'forward',
      title: t('soundChanges.lookupForward'),
      groups: groupRows(comparison.edges, false)
    },
    {
      direction: 'reverse',
      title: t('soundChanges.lookupReverse'),
      groups: groupRows(comparison.edges, true)
    }
  ])
  const notes = $derived(new Map(comparison.edges.map((edge) => [edge.id, explain(edge)])))
</script>

{#if comparison.edges.length}
  <div class="lookup">
    <div class="tables">
      {#each tables as table (table.direction)}
        <table data-chain-direction={table.direction}>
          <caption>{table.title}</caption>
          {#each table.groups as [group, rows] (group)}
            <tbody>
              {#if categorized || group === 'lookupZero'}
                <tr
                  ><th class="group" scope="rowgroup" colspan="2">{t(`soundChanges.${group}`)}</th
                  ></tr
                >
              {/if}
              {#each rows as row (row.sound)}
                <tr data-sound={row.sound ?? '∅'}>
                  <th scope="row"
                    ><span class="headword" class:short={Array.from(row.sound ?? '∅').length <= 10}
                      ><bdi>{row.sound ?? '∅'}</bdi><span class="direction" aria-hidden="true"
                        >{table.direction === 'forward' ? '→' : '←'}</span
                      ></span
                    ></th
                  >
                  <td>
                    {#each row.branches as edge, i (edge.id)}
                      {@const peer = table.direction === 'forward' ? edge.to : edge.from}
                      {#if i}<span class="slash" aria-hidden="true"> / </span>{/if}
                      <button
                        type="button"
                        class="branch"
                        aria-pressed={selected === edge.id}
                        data-peer={peer ?? '∅'}
                        onclick={() => onselectedge?.(edge)}
                      >
                        <bdi>{peer ?? '∅'}</bdi>
                        {#if notes.get(edge.id)}
                          <small>({notes.get(edge.id)})</small>{/if}
                      </button>
                    {/each}
                  </td>
                </tr>
              {/each}
            </tbody>
          {/each}
        </table>
      {/each}
    </div>
  </div>
{/if}

<style>
  .lookup {
    container-type: inline-size;
    min-inline-size: 0;
  }
  .tables {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 1.5rem;
    align-items: start;
  }
  table {
    inline-size: 100%;
    line-height: 1.45;
    border-collapse: collapse;
    text-align: start;
  }
  caption {
    padding-block: 0.35rem 0.55rem;
    text-align: start;
    font-weight: 600;
    font-size: 13px;
    color: var(--text);
  }
  th,
  td {
    padding: 0.32rem 0.4rem;
    border-block-end: 1px solid var(--border);
    text-align: start;
    vertical-align: baseline;
  }
  th[scope='row'] {
    width: 1%;
    padding-inline-end: 0.8rem;
    overflow-wrap: anywhere;
    max-width: 8rem;
  }
  .headword {
    display: inline-flex;
    align-items: baseline;
    gap: 0.4rem;
  }
  .headword.short bdi {
    white-space: nowrap;
  }
  bdi {
    font-family: var(--font-data);
    font-size: 1.06em;
  }
  .direction {
    color: var(--text-2);
    font-weight: normal;
  }
  .group {
    color: var(--accent-text);
    background: color-mix(in srgb, var(--accent-soft) 65%, var(--bg-elev));
    font-size: 0.85em;
  }
  .branch {
    display: inline;
    font: inherit;
    color: var(--text);
    padding: 0.08rem 0.18rem;
    border-radius: 4px;
    border: 0;
    background: transparent;
    text-align: start;
    cursor: pointer;
    overflow-wrap: anywhere;
  }
  .branch[aria-pressed='true'],
  .branch:hover,
  .branch:focus-visible {
    color: var(--accent-text);
    background: var(--accent-soft);
  }
  .branch[aria-pressed='true'] {
    box-shadow: inset 0 0 0 1px var(--accent);
  }
  small,
  .slash {
    color: var(--text-2);
  }
  small {
    font-size: 0.85em;
  }
  @container (max-width: 660px) {
    .tables {
      grid-template-columns: minmax(0, 1fr);
      gap: 1rem;
    }
  }
</style>
