// Mock OBS Studio speaking obs-websocket v5, for tests only.
// Implements the handshake (incl. password challenge auth) and every
// request StreamPilot uses, with in-memory state tests can assert on.
import { WebSocketServer } from 'ws';
import { createHash, randomBytes } from 'node:crypto';

const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';

export class MockObs {
  constructor({ password = '' } = {}) {
    this.password = password;
    this.state = {
      scenes: [
        { sceneName: 'Main', items: [
          { sourceName: 'Title Text', sceneItemId: 1, enabled: true },
          { sourceName: 'Mic', sceneItemId: 2, enabled: true },
        ] },
        { sceneName: 'BRB', items: [
          { sourceName: 'BRB Title', sceneItemId: 1, enabled: true },
        ] },
      ],
      currentScene: 'Main',
      inputs: new Map([
        ['Mic', { inputName: 'Mic', inputKind: 'wasapi_input_capture', muted: false, volumeDb: 0, settings: {} }],
        ['Desktop Audio', { inputName: 'Desktop Audio', inputKind: 'wasapi_output_capture', muted: false, volumeDb: -5, settings: {} }],
        ['Title Text', { inputName: 'Title Text', inputKind: 'text_gdiplus_v2', muted: false, volumeDb: 0, settings: { text: 'Hello' } }],
        ['BRB Title', { inputName: 'BRB Title', inputKind: 'text_gdiplus_v2', muted: false, volumeDb: 0, settings: { text: 'BRB' } }],
      ]),
      streaming: false,
      streamStartedAt: null,
      recording: false,
      recordStartedAt: null,
      replayActive: true,
      clipsSaved: 0,
      nextItemId: 100,
    };
    this.wss = null;
    this.port = null;
  }

  async start() {
    this.wss = new WebSocketServer({ port: 0 });
    await new Promise((resolve) => this.wss.on('listening', resolve));
    this.port = this.wss.address().port;
    this.wss.on('connection', (ws) => this.#onConnection(ws));
    return `ws://localhost:${this.port}`;
  }

  async close() {
    for (const client of this.wss?.clients ?? []) client.terminate();
    await new Promise((resolve) => this.wss.close(resolve));
  }

  #onConnection(ws) {
    const challenge = randomBytes(16).toString('base64');
    const salt = randomBytes(16).toString('base64');
    const hello = { obsWebSocketVersion: '5.5.2', rpcVersion: 1 };
    if (this.password) hello.authentication = { challenge, salt };
    ws.send(JSON.stringify({ op: 0, d: hello }));

    ws.on('message', (raw) => {
      const { op, d } = JSON.parse(raw.toString());
      if (op === 1) {
        if (this.password) {
          const secret = createHash('sha256').update(this.password + salt).digest('base64');
          const expected = createHash('sha256').update(secret + challenge).digest('base64');
          if (d.authentication !== expected) {
            ws.close(4009, 'Authentication failed');
            return;
          }
        }
        ws.send(JSON.stringify({ op: 2, d: { negotiatedRpcVersion: 1 } }));
      } else if (op === 6) {
        const { requestType, requestId, requestData } = d;
        const result = this.#handle(requestType, requestData ?? {});
        ws.send(JSON.stringify({
          op: 7,
          d: {
            requestType,
            requestId,
            requestStatus: result.error
              ? { result: false, code: result.error.code, comment: result.error.comment }
              : { result: true, code: 100 },
            ...(result.data ? { responseData: result.data } : {}),
          },
        }));
      }
    });
  }

  #scene(name) {
    return this.state.scenes.find((s) => s.sceneName === name);
  }

  #handle(type, data) {
    const s = this.state;
    const err = (code, comment) => ({ error: { code, comment } });
    const ok = (dataOut = {}) => ({ data: dataOut });

    switch (type) {
      case 'GetVersion':
        return ok({ obsVersion: '30.2.0', obsWebSocketVersion: '5.5.2', rpcVersion: 1, platform: 'windows' });
      case 'GetStats':
        return ok({
          cpuUsage: 12.5, memoryUsage: 640, activeFps: 60,
          renderSkippedFrames: 3, renderTotalFrames: 10000,
          outputSkippedFrames: 1, outputTotalFrames: 9000,
        });
      case 'GetSceneList':
        return ok({
          currentProgramSceneName: s.currentScene,
          currentPreviewSceneName: s.currentScene,
          scenes: s.scenes.map((scene, i) => ({ sceneName: scene.sceneName, sceneIndex: i })),
        });
      case 'GetCurrentProgramScene':
        return ok({ currentProgramSceneName: s.currentScene, sceneName: s.currentScene });
      case 'SetCurrentProgramScene': {
        if (!this.#scene(data.sceneName)) return err(600, 'No scene was found by that name.');
        s.currentScene = data.sceneName;
        return ok();
      }
      case 'CreateScene': {
        if (this.#scene(data.sceneName)) return err(601, 'A scene already exists by that name.');
        s.scenes.push({ sceneName: data.sceneName, items: [] });
        return ok({ sceneUuid: `uuid-${data.sceneName}` });
      }
      case 'CreateInput': {
        if (s.inputs.has(data.inputName)) return err(601, 'An input already exists by that name.');
        const scene = this.#scene(data.sceneName);
        if (!scene) return err(600, 'No scene was found by that name.');
        s.inputs.set(data.inputName, {
          inputName: data.inputName, inputKind: data.inputKind,
          muted: false, volumeDb: 0, settings: data.inputSettings ?? {},
        });
        const sceneItemId = s.nextItemId++;
        scene.items.push({ sourceName: data.inputName, sceneItemId, enabled: data.sceneItemEnabled !== false });
        return ok({ inputUuid: `uuid-${data.inputName}`, sceneItemId });
      }
      case 'GetInputList':
        return ok({ inputs: [...s.inputs.values()].map(({ inputName, inputKind }) => ({ inputName, inputKind })) });
      case 'GetInputMute': {
        const input = s.inputs.get(data.inputName);
        if (!input) return err(600, 'No input was found by that name.');
        if (/text|color|image/.test(input.inputKind)) return err(604, 'Input does not support audio.');
        return ok({ inputMuted: input.muted });
      }
      case 'SetInputMute': {
        const input = s.inputs.get(data.inputName);
        if (!input) return err(600, 'No input was found by that name.');
        input.muted = data.inputMuted;
        return ok();
      }
      case 'SetInputVolume': {
        const input = s.inputs.get(data.inputName);
        if (!input) return err(600, 'No input was found by that name.');
        input.volumeDb = data.inputVolumeDb;
        return ok();
      }
      case 'GetInputVolume': {
        const input = s.inputs.get(data.inputName);
        if (!input) return err(600, 'No input was found by that name.');
        return ok({ inputVolumeDb: input.volumeDb, inputVolumeMul: 1 });
      }
      case 'SetInputSettings': {
        const input = s.inputs.get(data.inputName);
        if (!input) return err(600, 'No input was found by that name.');
        input.settings = data.overlay
          ? { ...input.settings, ...data.inputSettings }
          : { ...data.inputSettings };
        return ok();
      }
      case 'GetSceneItemId': {
        const scene = this.#scene(data.sceneName);
        const item = scene?.items.find((i) => i.sourceName === data.sourceName);
        if (!item) return err(600, 'No scene item was found by that name.');
        return ok({ sceneItemId: item.sceneItemId });
      }
      case 'SetSceneItemEnabled': {
        const scene = this.#scene(data.sceneName);
        const item = scene?.items.find((i) => i.sceneItemId === data.sceneItemId);
        if (!item) return err(600, 'No scene item was found by that id.');
        item.enabled = data.sceneItemEnabled;
        return ok();
      }
      case 'GetStreamStatus':
        return ok({
          outputActive: s.streaming,
          outputReconnecting: false,
          outputDuration: s.streaming ? Date.now() - s.streamStartedAt : 0,
          outputBytes: s.streaming ? 5_000_000 : 0,
          outputSkippedFrames: 0,
          outputTotalFrames: 1000,
        });
      case 'StartStream':
        s.streaming = true; s.streamStartedAt = Date.now();
        return ok();
      case 'StopStream':
        s.streaming = false;
        return ok();
      case 'GetRecordStatus':
        return ok({
          outputActive: s.recording,
          outputPaused: false,
          outputDuration: s.recording ? Date.now() - s.recordStartedAt : 0,
          outputBytes: 0,
        });
      case 'StartRecord':
        s.recording = true; s.recordStartedAt = Date.now();
        return ok();
      case 'StopRecord':
        s.recording = false;
        return ok({ outputPath: '/tmp/stream-pilot-mock-recording.mp4' });
      case 'SaveReplayBuffer':
        if (!s.replayActive) return err(501, 'Replay buffer is not active.');
        s.clipsSaved += 1;
        return ok();
      case 'GetSourceScreenshot':
        return ok({ imageData: TINY_PNG });
      default:
        return err(204, `Unknown request type: ${type}`);
    }
  }
}
