<script lang="ts">
  import type { Language, Lexeme, PitchAccent, Project } from '$lib/core/model'
  import {
    resolveWordTone,
    toneTier,
    toneMarkedIPA,
    type ToneRealization
  } from '$lib/core/toneFlow'
  import { pronText } from './labels'
  import { toneGeometry } from './toneGeometry'
  import { t } from '$lib/i18n/index.svelte'
  import HelpDot from './HelpDot.svelte'
  import ToneBars from './ToneBars.svelte'
  let {
    language,
    ipa,
    choice,
    project,
    lexeme,
    compact = false,
    realization
  }: {
    language: Language
    ipa: string
    choice?: PitchAccent | null
    project?: Project
    lexeme?: Lexeme
    compact?: boolean
    realization?: ToneRealization | null
  } = $props()
  const result = $derived(
    realization === undefined
      ? resolveWordTone(project, language, ipa, lexeme, choice ?? lexeme?.pitchAccent)
      : realization
  )
  const geometry = $derived(result ? toneGeometry(result, compact) : null)
  const marks = $derived(result ? toneMarkedIPA(ipa, result) : ipa)
</script>

{#if result && geometry}<figure
    class="pitch"
    class:compact
    class:bars={compact && language.prosody.pitchDisplay === 'bars'}
    data-pitch-contour
    data-tone-source={result.source}
    data-pitch-pattern={choice?.patternId ??
      lexeme?.pitchAccent?.patternId ??
      language.prosody.defaultPitchPatternId ??
      ''}
    data-pitch-levels={toneTier(result.surface).replace(/ /g, '')}
    data-pitch-after={toneTier(result.following ? [result.following] : [])}
    aria-label={toneTier(result.surface)}
  >
    {#if !compact}<figcaption>
        {result.label || t('toneFlow.title')} · {t(`pitchAccent.${result.unit}`)}<HelpDot
          tip={t('toneFlow.graphHint')}
        />
      </figcaption>{/if}
    <div class="inline">
      <div class="scroll grow">
        {#if compact && language.prosody.pitchDisplay === 'bars'}<ToneBars
            {ipa}
            {result}
            {language}
            {project}
          />{:else if compact && (language.prosody.pitchDisplay ?? 'marks') === 'marks'}<span
            class="data tone-marked"
            data-tone-marked>{pronText(marks, language, project)}</span
          >{:else}{#if compact}<span class="data tone-original" data-tone-original
              >{pronText(ipa, language, project)}</span
            >{/if}<svg
            width={geometry.width}
            height={geometry.height}
            viewBox={`0 0 ${geometry.width} ${geometry.height}`}
            role="img"
            aria-label={t('pitchAccent.contour')}
          >
            <path
              d={geometry.path}
              fill="none"
              stroke="currentColor"
              stroke-width={compact ? 1.4 : 2}
            />
            {#each geometry.points as p, i (i)}{#if p.level !== null}<circle
                  cx={p.x}
                  cy={p.y}
                  r={compact ? 1.5 : 2.6}
                  fill={i === geometry.points.length - 1 && result.following
                    ? 'var(--bg-elev)'
                    : 'currentColor'}
                  stroke="currentColor"
                />{#if !compact}<text class="level" x={p.x} y={p.y - 5} text-anchor="middle"
                    >{p.level === 5
                      ? 'H'
                      : p.level === 1
                        ? 'L'
                        : p.level === 3
                          ? 'M'
                          : p.level}</text
                  >{/if}{/if}{/each}
            {#if !compact}{#each geometry.labels as label, i (i)}<text
                  data-pitch-unit={i < result.units.length ? i + 1 : undefined}
                  x={label.x}
                  y="80"
                  text-anchor="middle"
                  class:following={i === result.units.length}>{label.text}</text
                >{/each}{/if}
            {#each geometry.arrows as a, i (i)}<path
                data-pitch-arrow={a.unit}
                data-pitch-arrow-direction={a.up ? 'up' : 'down'}
                d={a.up ? `M${a.x},${a.y + 9}v-8m-3,3l3,-3l3,3` : `M${a.x},${a.y}v8m-3,-3l3,3l3,-3`}
                stroke="var(--warn)"
                fill="none"
                stroke-width="1.3"
              />{/each}
          </svg>{/if}
      </div>
      {#if compact}<code class="tier" data-tone-tier title={toneTier(result.surface)}
          >{toneTier(result.surface).replace(/ /g, '')}</code
        >{#if result.following}<span
            class="following small"
            data-tone-following
            title={t('toneFlow.graphHint')}>({toneTier([result.following])})</span
          >{/if}{/if}
    </div>
    {#if !compact}<div class="small tier" data-tone-tier>{toneTier(result.surface)}</div>{/if}
  </figure>{/if}

<style>
  .pitch {
    margin: 4px 0;
    color: var(--accent);
    max-inline-size: 100%;
    min-inline-size: 0;
  }
  .pitch.compact {
    margin: 2px 0;
  }
  .inline {
    display: flex;
    align-items: center;
    gap: 8px;
    min-inline-size: 0;
  }
  .scroll {
    overflow-x: auto;
    min-inline-size: 0;
  }
  .compact .scroll {
    display: flex;
    flex: 0 1 auto;
    align-items: center;
    gap: 6px;
  }
  .bars .inline,
  .bars .scroll {
    align-items: baseline;
  }
  .bars .scroll {
    overflow-y: hidden;
  }
  .grow {
    flex: 1;
  }
  figcaption {
    font-size: 11px;
    color: var(--text-3);
    display: flex;
    align-items: center;
    gap: 5px;
  }
  svg {
    display: block;
    max-inline-size: none;
    flex: none;
    font-family: var(--font-data);
  }
  text {
    fill: var(--text);
    font-size: 11px;
  }
  .following,
  .level {
    fill: var(--text-3);
    font-size: 9px;
    color: var(--text-3);
  }
  .tier {
    color: var(--text-2);
    font-size: 11px;
    white-space: nowrap;
  }
  .compact .tier {
    flex: none;
    max-inline-size: 40%;
    overflow-x: auto;
  }
  .tone-marked,
  .tone-original {
    white-space: nowrap;
    font-size: 14px;
    color: var(--text);
  }
</style>
