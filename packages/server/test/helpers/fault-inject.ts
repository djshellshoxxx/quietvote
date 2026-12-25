// Preloaded with --import into a real server child: on request of the parent, raise an error that nothing handles. The message
// and an attached property hold values that must never reach the server's output.
export const PRIVATE_VALUES = ['qvr_token_5f1c9a', 'e1ec710n-0f-a-v0ter', 'attached-secret-77'] as const;

process.on('message', (message: unknown) => {
  if (message !== 'fault:exception' && message !== 'fault:rejection') return;
  const error = Object.assign(new Error(`token ${PRIVATE_VALUES[0]} election ${PRIVATE_VALUES[1]}`), { secret: PRIVATE_VALUES[2] });
  setImmediate(() => {
    if (message === 'fault:exception') throw error;
    void Promise.reject(error);
  });
});
