<script setup lang="ts">
import ProviderManage from '../components/AI/ProviderManage.vue'
</script>

<template>
  <UCard
    data-help="按供应商管理 API 地址、密钥、协议及下属模型，并支持供应商与模型两级高级 JSON 配置继承合并。请勿分享含密钥的导出文件。"
  >
    <template #header><h2 class="font-semibold">AI 供应商配置</h2></template>
    <ProviderManage />
  </UCard>
</template>
