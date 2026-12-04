import { describe, expect, it, vi } from "vitest";
import {
  createSandboxChannel,
  isSandboxMessage,
  type SandboxChannelOptions,
} from "./pluginSandbox";

const createFakeTransport = () => {
  const posted: any[] = [];
  let handler: ((data: unknown) => void) | null = null;
  const options: SandboxChannelOptions = {
    post: (message) => {
      posted.push(message);
    },
    subscribe: (next) => {
      handler = next;
      return () => {
        handler = null;
      };
    },
  };
  return {
    options,
    posted,
    emit: (data: unknown) => handler && handler(data),
    isSubscribed: () => handler !== null,
  };
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("isSandboxMessage", () => {
  it("rejects messages without matching nonce", () => {
    expect(isSandboxMessage({ type: "ready", nonce: "b" }, "a")).toBe(false);
    expect(isSandboxMessage({ type: "ready", nonce: "" }, "a")).toBe(false);
    expect(isSandboxMessage({ type: "ready" }, "a")).toBe(false);
    expect(isSandboxMessage({ nonce: "a" }, "a")).toBe(false);
    expect(isSandboxMessage("ready", "a")).toBe(false);
    expect(isSandboxMessage(null, "a")).toBe(false);
  });

  it("accepts messages from the same sandbox", () => {
    expect(isSandboxMessage({ type: "ready", nonce: "a" }, "a")).toBe(true);
  });
});

describe("createSandboxChannel", () => {
  it("resolves start when the sandbox reports ready", async () => {
    const transport = createFakeTransport();
    const channel = createSandboxChannel(transport.options);
    const started = channel.start({
      type: "init",
      nonce: "n1",
      fnName: "translate",
      kind: "translation",
      script: "window.translate = async () => ''",
    });
    expect(transport.posted[0]).toMatchObject({ type: "init", nonce: "n1" });
    transport.emit({ type: "ready", nonce: "n1" });
    await expect(started).resolves.toBeUndefined();
    channel.close();
  });

  it("ignores ready messages with a wrong nonce", async () => {
    const transport = createFakeTransport();
    const channel = createSandboxChannel({
      ...transport.options,
      readyTimeout: 20,
    });
    const started = channel.start({
      type: "init",
      nonce: "n1",
      fnName: "translate",
      kind: "translation",
      script: "",
    });
    transport.emit({ type: "ready", nonce: "n2" });
    await expect(started).rejects.toThrow("did not start in time");
    channel.close();
  });

  it("rejects start when the plugin script fails", async () => {
    const transport = createFakeTransport();
    const channel = createSandboxChannel(transport.options);
    const started = channel.start({
      type: "init",
      nonce: "n1",
      fnName: "getDictText",
      kind: "dictionary",
      script: "",
    });
    transport.emit({
      type: "init-error",
      nonce: "n1",
      message: "Invalid custom dictionary plugin",
    });
    await expect(started).rejects.toThrow("Invalid custom dictionary plugin");
    channel.close();
  });

  it("matches results to their call id", async () => {
    const transport = createFakeTransport();
    const channel = createSandboxChannel(transport.options);
    const started = channel.start({
      type: "init",
      nonce: "n1",
      fnName: "translate",
      kind: "translation",
      script: "",
    });
    transport.emit({ type: "ready", nonce: "n1" });
    await started;

    const first = channel.call(["a"]);
    const second = channel.call(["b"]);
    const firstId = transport.posted.at(-2).id;
    const secondId = transport.posted.at(-1).id;
    expect(firstId).not.toBe(secondId);

    transport.emit({ type: "result", nonce: "n1", id: secondId, value: "B" });
    transport.emit({ type: "result", nonce: "n1", id: firstId, value: "A" });

    await expect(first).resolves.toBe("A");
    await expect(second).resolves.toBe("B");
    channel.close();
  });

  it("maps sandbox errors to rejections", async () => {
    const transport = createFakeTransport();
    const channel = createSandboxChannel(transport.options);
    const started = channel.start({
      type: "init",
      nonce: "n1",
      fnName: "translate",
      kind: "translation",
      script: "",
    });
    transport.emit({ type: "ready", nonce: "n1" });
    await started;

    const call = channel.call(["a"]);
    transport.emit({
      type: "error",
      nonce: "n1",
      id: transport.posted.at(-1).id,
      message: "boom",
    });
    await expect(call).rejects.toThrow("boom");
    channel.close();
  });

  it("times out a call and notifies the runner", async () => {
    const transport = createFakeTransport();
    const onTimeout = vi.fn();
    const channel = createSandboxChannel({
      ...transport.options,
      onTimeout,
      callTimeout: 20,
    });
    const started = channel.start({
      type: "init",
      nonce: "n1",
      fnName: "translate",
      kind: "translation",
      script: "",
    });
    transport.emit({ type: "ready", nonce: "n1" });
    await started;

    await expect(channel.call(["a"])).rejects.toThrow("timed out");
    expect(onTimeout).toHaveBeenCalledTimes(1);
    channel.close();
  });

  it("forwards sandbox logs", async () => {
    const transport = createFakeTransport();
    const onLog = vi.fn();
    const channel = createSandboxChannel({ ...transport.options, onLog });
    const started = channel.start({
      type: "init",
      nonce: "n1",
      fnName: "translate",
      kind: "translation",
      script: "",
    });
    transport.emit({ type: "ready", nonce: "n1" });
    await started;

    transport.emit({ type: "log", nonce: "n1", text: "hello" });
    expect(onLog).toHaveBeenCalledWith("hello");
    channel.close();
  });

  it("rejects pending calls when closed", async () => {
    const transport = createFakeTransport();
    const channel = createSandboxChannel(transport.options);
    const started = channel.start({
      type: "init",
      nonce: "n1",
      fnName: "translate",
      kind: "translation",
      script: "",
    });
    transport.emit({ type: "ready", nonce: "n1" });
    await started;

    const call = channel.call(["a"]);
    channel.close();
    await expect(call).rejects.toThrow("closed");
    await expect(channel.call(["b"])).rejects.toThrow("closed");
    expect(transport.isSubscribed()).toBe(false);
    await flush();
  });
});
