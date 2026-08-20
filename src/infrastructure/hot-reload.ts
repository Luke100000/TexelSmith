const RECONNECT_DELAY_MS = 1_000;

export function startHotReload(pluginId: string, port: number): () => void {
    let disposed = false;
    let reloadRequested = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    let socket: WebSocket | undefined;

    const connect = (): void => {
        if (disposed) return;

        socket = new WebSocket(`ws://127.0.0.1:${port}`);

        socket.addEventListener('message', (event) => {
            if (event.data !== 'reload' || reloadRequested) return;

            reloadRequested = true;
            socket?.close();
            Plugins.registered[pluginId]?.reload();
        });

        socket.addEventListener('close', () => {
            socket = undefined;

            if (!disposed && !reloadRequested) {
                reconnectTimer = setTimeout(connect, RECONNECT_DELAY_MS);
            }
        });

        socket.addEventListener('error', () => {
            socket?.close();
        });
    };

    connect();

    return () => {
        disposed = true;

        if (reconnectTimer !== undefined) {
            clearTimeout(reconnectTimer);
        }

        socket?.close();
        socket = undefined;
    };
}
