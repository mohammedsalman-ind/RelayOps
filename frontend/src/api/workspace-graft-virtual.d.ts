declare module 'virtual:flowtask-workspace-graft' {
  export const getProjectProgress: ((credential: string, projectId: string) => Promise<string>) | undefined;
}
