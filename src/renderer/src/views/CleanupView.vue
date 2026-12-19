<script setup lang="ts">
import PlannedFeature from '../components/PlannedFeature.vue'
</script>

<template>
  <PlannedFeature
    summary="The Cleanup Queue will take you through your senders one at a time, so you can decide what happens to all of their email at once."
    :features="['Keep, archive, move or bin everything from a sender', 'Protect senders you never want cleaned up', 'Turn a decision into a rule for future email']"
  >
    <p class="mt-3">Until then, <RouterLink to="/senders" class="link link-primary">Senders</RouterLink> shows who sends the most and what takes up the most space.</p>
  </PlannedFeature>
</template>
