const http = require("http");
const https = require("https");
const net = require("net");
const { Agent } = require("agent-base");
const { HttpsProxyAgent } = require("https-proxy-agent");
const { SocksProxyAgent } = require("socks-proxy-agent");

// 把 Chromium 的代理决策（session.resolveProxy）复用到 Node 的 http/https/axios 请求上。
// 每个新连接按目标 URL 解析一次，PAC、bypass、系统代理切换的行为与渲染进程一致。
const parseResolvedProxy = (resolved) => {
  const first = String(resolved || "DIRECT")
    .split(";")[0]
    .trim();
  const [type, address] = first.split(/\s+/);
  if (!address) {
    return null;
  }
  switch (type.toUpperCase()) {
    case "PROXY":
      return `http://${address}`;
    case "HTTPS":
      return `https://${address}`;
    case "SOCKS":
      return `socks4://${address}`;
    case "SOCKS5":
      return `socks5://${address}`;
    default:
      return null;
  }
};

const createSystemProxyAgent = (session) => {
  const directHttpAgent = new http.Agent();
  const directHttpsAgent = new https.Agent();
  const proxyAgents = new Map();

  const getProxyAgent = (proxyUrl) => {
    let agent = proxyAgents.get(proxyUrl);
    if (!agent) {
      agent = proxyUrl.startsWith("socks")
        ? new SocksProxyAgent(proxyUrl)
        : new HttpsProxyAgent(proxyUrl);
      proxyAgents.set(proxyUrl, agent);
    }
    return agent;
  };

  class SystemProxyAgent extends Agent {
    async connect(req, opts) {
      const secure = Boolean(opts.secureEndpoint);
      const protocol = secure ? "https" : "http";
      const port = opts.port || (secure ? 443 : 80);
      const host = opts.host || opts.hostname || "";
      const formattedHost = net.isIPv6(host) ? `[${host}]` : host;
      const reqPath =
        req && typeof req.path === "string" && req.path.startsWith("/")
          ? req.path
          : "/";
      const targetUrl = `${protocol}://${formattedHost}:${port}${reqPath}`;

      let resolved = "DIRECT";
      try {
        resolved = await session.resolveProxy(targetUrl);
      } catch (error) {
        resolved = "DIRECT";
      }
      const proxyUrl = parseResolvedProxy(resolved);
      if (proxyUrl) {
        return getProxyAgent(proxyUrl);
      }
      return secure ? directHttpsAgent : directHttpAgent;
    }
  }

  return new SystemProxyAgent();
};

module.exports = {
  createSystemProxyAgent,
  _internal: {
    parseResolvedProxy,
  },
};
