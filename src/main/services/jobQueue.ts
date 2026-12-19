/** Runs jobs that talk to a mailbox one at a time, so a synchronisation never overlaps a move. */
export function createJobQueue() {
  let last: Promise<void> = Promise.resolve()
  return {
    /** `job` must handle its own errors. */
    run: (job: () => Promise<void>): Promise<void> => (last = last.then(job)),
    /** Settles when everything queued so far has finished. */
    idle: (): Promise<void> => last
  }
}
export type JobQueue = ReturnType<typeof createJobQueue>
