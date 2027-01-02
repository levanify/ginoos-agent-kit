// oxlint-disable-next-line kit/no-real-clock -- Office promises people a speed, so these tests and tools measure the computer
export const passedSince = (start: number): number => performance.now() - start
// oxlint-disable-next-line kit/no-real-clock -- a file, a child process and a server of its own live by the real clock
export const ageOf = (moment: number): number => Date.now() - moment
