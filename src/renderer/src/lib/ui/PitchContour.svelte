<script lang="ts">
  import type { Language, PitchAccent, Project } from '$lib/core/model'
  import { pitchContour, pitchLayout } from '$lib/core/pitchAccent'
  import HelpDot from './HelpDot.svelte'
  import { t } from '$lib/i18n/index.svelte'
  let {
    language,
    ipa,
    choice,
    project,
    compact = false
  }: {
    language: Language
    ipa: string
    choice?: PitchAccent | null
    project?: Project
    compact?: boolean
  } = $props()
  const contour = $derived(pitchContour(language, ipa, choice, project))
  const layout = $derived(pitchLayout(contour?.units ?? [], t('pitchAccent.following'), compact))
  const y = (level: 'H' | 'L'): number => (level === 'H' ? 24 : 46)
  const path = $derived.by(() => {
    if (!contour) return ''
    const values = [...contour.levels, contour.after]
    return values.map((v, i) => `${i ? 'L' : 'M'} ${layout.xs[i]} ${y(v)}`).join(' ')
  })
</script>

{#if contour}<figure
    class="pitch"
    class:compact
    data-pitch-contour
    data-pitch-pattern={contour.pattern.id}
    data-pitch-levels={contour.levels.join('')}
    data-pitch-after={contour.after}
    aria-label={`${contour.pattern.name}: ${contour.levels.join(' ')} → ${contour.after}`}
  >
    <figcaption>
      {contour.pattern.name} · {t(`pitchAccent.${contour.pattern.unit}`)}
      <HelpDot tip={t('pitchAccent.followingHint')} />
    </figcaption>
    <div class="scroll">
      <svg
        viewBox={`0 0 ${layout.width} 84`}
        width={layout.width}
        height="84"
        role="img"
        aria-label={t('pitchAccent.contour')}
      >
        <path d={path} fill="none" stroke="currentColor" stroke-width="2" />
        {#each contour.units as label, i (i)}<circle
            cx={layout.xs[i]}
            cy={y(contour.levels[i])}
            r="3"
            fill="currentColor"
          /><text class="level" x={layout.xs[i]} y={y(contour.levels[i]) - 8} text-anchor="middle"
            >{contour.levels[i]}</text
          ><text data-pitch-unit x={layout.xs[i]} y="72" text-anchor="middle">{label}</text>{/each}
        <circle
          cx={layout.xs[contour.units.length]}
          cy={y(contour.after)}
          r="3"
          fill="var(--bg-elev)"
          stroke="currentColor"
        /><text
          class="level"
          x={layout.xs[contour.units.length]}
          y={y(contour.after) - 8}
          text-anchor="middle">{contour.after}</text
        ><text x={layout.xs[contour.units.length]} y="72" text-anchor="middle" class="following"
          >{t('pitchAccent.following')}</text
        >
        {#each contour.falls as at (at)}<path
            data-pitch-fall={at}
            d={`M ${(layout.xs[at - 1] + layout.xs[at]) / 2} 28 v 15 m -3 -4 3 4 3 -4`}
            stroke="var(--warn)"
            fill="none"
            stroke-width="1.5"
          />{/each}
      </svg>
    </div>
  </figure>{/if}

<style>
  .pitch {
    margin: 4px 0;
    color: var(--accent);
    max-inline-size: 100%;
  }
  .scroll {
    overflow-x: auto;
  }
  figcaption {
    font-size: 11px;
    color: var(--text-3);
  }
  svg {
    display: block;
    max-inline-size: none;
  }
  text {
    fill: var(--text);
    font-size: 11px;
  }
  .following,
  .level {
    fill: var(--text-3);
    font-size: 9px;
  }
  .compact figcaption {
    font-size: 10px;
  }
</style>
