// The MV3 APIs used by this extension.
declare namespace ChromeDebugger {
    type Target = { tabId?: number };
    function attach(target: Target, version: string): Promise<void>;
    function detach(target: Target): Promise<void>;
    function sendCommand(target: Target, method: string, params?: object): Promise<object | undefined>;
    const onDetach: { addListener(callback: (target: Target, reason: string) => void): void };
}
declare namespace ChromeTabs {
    type Tab = { id?: number; url?: string; pendingUrl?: string; windowId: number; status?: string };
    function get(id: number): Promise<Tab>;
    function query(query: { active?: boolean; currentWindow?: boolean }): Promise<Tab[]>;
    function create(options: { url: string }): Promise<Tab>;
    function update(id: number, properties: { active: boolean }): Promise<Tab>;
}
declare namespace ChromeWindows {
    function update(id: number, properties: { focused: boolean }): Promise<object>;
}
declare namespace ChromeRuntime {
    const id: string;
    function getURL(path: string): string;
    function sendMessage(message: unknown): Promise<unknown>;
    const onMessage: {
      addListener(listener: (message: unknown, sender: { id?: string; url?: string; tab?: ChromeTabs.Tab; frameId?: number }, reply: (response: unknown) => void) => boolean | void): void;
    };
}
declare namespace ChromeStorage {
    const local: {
      get(key: string): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
    };
    const session: {
      get(key: string): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
      remove(keys: string | string[]): Promise<void>;
    };
    const onChanged: {
      addListener(callback: (changes: Record<string, { newValue?: unknown }>, area: string) => void): void;
      removeListener(callback: (changes: Record<string, { newValue?: unknown }>, area: string) => void): void;
    };
}

declare const chrome: {
  scripting: {
    executeScript(options: { target: { tabId: number }; files: string[] }): Promise<unknown[]>;
  };
  debugger: typeof ChromeDebugger;
  tabs: typeof ChromeTabs;
  windows: typeof ChromeWindows;
  runtime: typeof ChromeRuntime;
  storage: typeof ChromeStorage;
};

declare module 'virtual:page-probe' {
  const source: string;
  export default source;
}
declare module '*.css';
declare module '*.css?inline' { const styles: string; export default styles; }
