<script lang="ts" setup>
const value = defineModel<string[]>('value', { required: true })
// const options = defineModel<string[]>('options', { required: true })

const delimiter = /,|\s|\||，|、|;|；/

// reka-ui 内置 addOnPaste 不会过滤空字符串，连续分隔符（如 ", "）会写入空标签导致匹配误命中，因此手动拆分并过滤空项。
function onPaste(event: ClipboardEvent) {
  const text = event.clipboardData?.getData('text')
  if (!text || !delimiter.test(text)) return
  event.preventDefault()
  const input = event.target instanceof HTMLInputElement ? event.target : null
  const start = input?.selectionStart ?? input?.value.length ?? 0
  const end = input?.selectionEnd ?? input?.value.length ?? 0
  const merged = input ? `${input.value.slice(0, start)}${text}${input.value.slice(end)}` : text
  const items = merged
    .split(delimiter)
    .map((item) => item.trim())
    .filter(Boolean)
  if (input) input.value = ''
  if (!items.length) return
  const current = Array.isArray(value.value) ? value.value : []
  value.value = [...new Set([...current, ...items])]
}
</script>

<template>
  <UInputTags
    v-model="value"
    placeholder=""
    :delimiter="delimiter"
    addOnTab
    addOnBlur
    :duplicate="false"
    class="w-full"
    @paste="onPaste"
  />
</template>
