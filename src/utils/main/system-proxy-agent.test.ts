import { afterEach, describe, expect, it, vi } from "vitest";
import http from "node:http";
import net from "node:net";
import axios from "axios";
import systemProxyAgentModule from "./system-proxy-agent";

interface SystemProxyAgentModule {
  createSystemProxyAgent: (session: {
    resolveProxy: (url: string) => Promise<string>;
  }) => http.Agent;
  _internal: {
    parseResolvedProxy: (resolved: unknown) => string | null;
  };
}

const { createSystemProxyAgent, _internal } =
  systemProxyAgentModule as unknown as SystemProxyAgentModule;

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) {
    await cleanup();
  }
});

const listen = (server: net.Server) =>
  new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });

const createTargetServer = async () => {
  const server = http.createServer((req, res) => {
    res.end("ok");
  });
  await listen(server);
  const port = (server.address() as net.AddressInfo).port;
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      })
  );
  return { url: `http://127.0.0.1:${port}/` };
};

// 最小的 HTTP CONNECT 代理：把隧道直接转发到 CONNECT 里请求的目标
const createConnectProxy = async () => {
  let connections = 0;
  const sockets = new Set<net.Socket>();
  const server = net.createServer((client) => {
    sockets.add(client);
    client.on("close", () => sockets.delete(client));
    let buffer = Buffer.alloc(0);
    const onData = (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      const headerEnd = buffer.indexOf("\r\n\r\n");
      if (headerEnd === -1) return;
      client.off("data", onData);
      const requestLine = buffer
        .subarray(0, headerEnd)
        .toString("latin1")
        .split("\r\n")[0];
      const [method, target] = requestLine.split(" ");
      if (method !== "CONNECT" || !target) {
        client.end("HTTP/1.1 405 Method Not Allowed\r\n\r\n");
        return;
      }
      connections += 1;
      const colon = target.lastIndexOf(":");
      const host = target.slice(0, colon).replace(/^\[|\]$/g, "");
      const port = Number(target.slice(colon + 1));
      const upstream = net.connect(port, host, () => {
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        const rest = buffer.subarray(headerEnd + 4);
        if (rest.length > 0) {
          upstream.write(rest);
        }
        upstream.pipe(client);
        client.pipe(upstream);
      });
      sockets.add(upstream);
      upstream.on("close", () => sockets.delete(upstream));
      upstream.on("error", () => client.destroy());
      client.on("error", () => upstream.destroy());
    };
    client.on("data", onData);
  });
  await listen(server);
  const port = (server.address() as net.AddressInfo).port;
  cleanups.push(async () => {
    for (const socket of sockets) {
      socket.destroy();
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return { port, connections: () => connections };
};

const httpGet = (url: string, agent: http.Agent) =>
  new Promise<string>((resolve, reject) => {
    const req = http.get(url, { agent }, (res) => {
      let data = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        data += chunk;
      });
      res.on("end", () => resolve(data));
    });
    req.on("error", reject);
  });

describe("parseResolvedProxy", () => {
  it.each([
    ["DIRECT", null],
    ["PROXY 127.0.0.1:7890", "http://127.0.0.1:7890"],
    ["PROXY 127.0.0.1:7890; DIRECT", "http://127.0.0.1:7890"],
    ["HTTPS proxy.local:443", "https://proxy.local:443"],
    ["SOCKS 127.0.0.1:1080", "socks4://127.0.0.1:1080"],
    ["SOCKS5 127.0.0.1:1080", "socks5://127.0.0.1:1080"],
    ["", null],
  ])("parses %s", (input, expected) => {
    expect(_internal.parseResolvedProxy(input)).toBe(expected);
  });
});

describe("createSystemProxyAgent", () => {
  it("connects directly when Chromium resolves DIRECT", async () => {
    const target = await createTargetServer();
    const resolveProxy = vi.fn(async () => "DIRECT");
    const agent = createSystemProxyAgent({ resolveProxy });

    expect(await httpGet(target.url, agent)).toBe("ok");
    expect(resolveProxy).toHaveBeenCalledWith(target.url);
  });

  it("routes axios requests through the resolved proxy", async () => {
    const target = await createTargetServer();
    const proxy = await createConnectProxy();
    const resolveProxy = vi.fn(
      async () => `PROXY 127.0.0.1:${proxy.port}; DIRECT`
    );
    const originalHttpAgent = http.globalAgent;
    http.globalAgent = createSystemProxyAgent({ resolveProxy });
    try {
      const response = await axios.get(target.url, { proxy: false });
      expect(response.data).toBe("ok");
      expect(proxy.connections()).toBe(1);
      expect(resolveProxy).toHaveBeenCalledWith(target.url);
    } finally {
      http.globalAgent = originalHttpAgent;
    }
  });

  it("falls back to a direct connection when resolution fails", async () => {
    const target = await createTargetServer();
    const agent = createSystemProxyAgent({
      resolveProxy: async () => {
        throw new Error("resolve failed");
      },
    });

    expect(await httpGet(target.url, agent)).toBe("ok");
  });
});
