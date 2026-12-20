<script setup lang="ts">
import { computed } from 'vue'
const props = withDefaults(defineProps<{ value: number; label?: string; color?: string; suffix?: string }>(), { label: '', color: 'var(--accent)', suffix: '%' })
const R = 45, C = 2 * Math.PI * R
const safe = computed(() => Number.isFinite(props.value) ? Math.max(0, Math.min(100, props.value)) : 0)
const dash = computed(() => `${safe.value / 100 * C} ${C}`)
</script>

<template>
  <div class="ring-meter">
    <svg viewBox="0 0 112 112" aria-hidden="true">
      <circle class="track" cx="56" cy="56" :r="R" />
      <circle class="fill" cx="56" cy="56" :r="R" :stroke="color" :stroke-dasharray="dash" />
    </svg>
    <div class="ring-center"><strong>{{ Number.isFinite(value) ? Math.round(safe) + suffix : '—' }}</strong><small v-if="label">{{ label }}</small></div>
  </div>
</template>
