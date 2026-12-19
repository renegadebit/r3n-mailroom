<script setup lang="ts">
import PlannedFeature from '../components/PlannedFeature.vue'
</script>

<template>
  <PlannedFeature
    summary="Rules will process email automatically, based on conditions you choose."
    :features="['Match on sender, subject, age, size and more', 'Preview what a rule would affect before turning it on', 'Keep email from a sender only for as long as you need it']"
  />
</template>
