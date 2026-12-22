type Frame = { id: string; loaderId: string; securityOrigin: string; url?: string };
type Tree = { frameTree: { frame: Frame } };
type Evaluation<T> = { exceptionDetails?: object; result: { value?: T } };

export class Connection {
  attached = false;
  context?: number;
  readonly target: { tabId: number };

  constructor(tabId: number) { this.target = { tabId }; }

  async attach() {
    try {
      await chrome.debugger.attach(this.target, '1.3');
      this.attached = true;
    } catch {
      throw new Error('Chrome could not attach to this tab. Close DevTools or another debugger and check that Chrome allows debugging this page.');
    }
  }

  async send<T = object>(method: string, params?: object): Promise<T> {
    if (!this.attached) throw new Error('Chrome disconnected the debugger.');
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        chrome.debugger.sendCommand(this.target, method, params).then(value => value as T, () => {
          throw new Error('Chrome could not complete ' + method + '. The tab may have navigated or closed.');
        }),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(new Error('Chrome did not respond in time.')), 8000);
        }),
      ]);
    } finally {
      clearTimeout(timeout);
    }
  }

  async frame() {
    return (await this.send<Tree>('Page.getFrameTree')).frameTree.frame;
  }

  async createWorld(frameId: string) {
    const { executionContextId } = await this.send<{ executionContextId: number }>('Page.createIsolatedWorld',
      { frameId, worldName: 'Responsive Doctor' });
    this.context = executionContextId;
  }

  async evaluate<T>(expression: string, awaitPromise = false): Promise<T> {
    if (this.context === undefined) throw new Error('The scan page is unavailable.');
    const result = await this.send<Evaluation<T>>('Runtime.evaluate', {
      expression, contextId: this.context, returnByValue: true, awaitPromise, timeout: 4000,
    });
    if (result.exceptionDetails) throw new Error('The page could not finish layout measurement.');
    return result.result.value as T;
  }

  async detach() {
    if (this.attached) {
      this.attached = false;
      await chrome.debugger.detach(this.target);
    }
  }
}
