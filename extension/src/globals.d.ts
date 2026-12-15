declare const __MG_API_ORIGIN__: string;
declare const __MG_DASHBOARD_URL__: string;

declare namespace chrome {
  namespace storage {
    namespace session {
      function get(key: string | string[]): Promise<Record<string, unknown>>;
      function set(items: Record<string, unknown>): Promise<void>;
      function remove(key: string | string[]): Promise<void>;
    }
  }
  namespace runtime {
    const lastError: { message?: string } | undefined;
    function sendMessage<T = unknown>(message: unknown): Promise<T>;
    const onMessage: {
      addListener(
        listener: (
          message: unknown,
          sender: unknown,
          sendResponse: (response: unknown) => void,
        ) => boolean | void,
      ): void;
    };
  }
}
