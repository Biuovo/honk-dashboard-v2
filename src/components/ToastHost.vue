<script setup lang="ts">
import { CircleCheck, CircleAlert, Info, X } from 'lucide-vue-next'
import { useAppStore } from '../stores/app'
const store = useAppStore()
</script>

<template>
  <Teleport to="body">
    <div id="toast-root" class="toast-host" aria-live="polite">
      <div v-for="item in store.toasts" :key="item.id" class="toast-item" :class="item.kind">
          <CircleCheck v-if="item.kind === 'ok'" :size="16" />
          <CircleAlert v-else-if="item.kind === 'error'" :size="16" />
          <Info v-else :size="16" />
          <span>{{ item.text }}</span>
          <button type="button" aria-label="关闭提示" @click="store.dismissToast(item.id)"><X :size="13" /></button>
      </div>
    </div>
  </Teleport>
</template>
