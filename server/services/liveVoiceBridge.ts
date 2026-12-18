import type { IncomingMessage } from 'node:http';
import {
  Modality,
  type FunctionDeclaration,
  type LiveServerMessage,
  type Session,
  Type,
} from '@google/genai';
import { WebSocket, WebSocketServer } from 'ws';
import {
  buildHbaSystemInstruction,
  runExternalWebLookup,
} from './aiProvider.ts';
import { getGeminiLiveClient, isGeminiConfigured } from './geminiClient.ts';
import { retrieveApprovedKnowledge } from './knowledgeStore.ts';
import { retrievePermittedReportsForAi } from './reportDirectoryStore.ts';
import {
  getAuthorisedOperationalContext,
  hasCapability,
  resolveSecurityContextWithToken,
} from './securityGate.ts';

export const HBA_VOICE_MODEL = 'gemini-3.8-live';

interface ClientControlMessage {
  type?: 'init' | 'audio' | 'text' | 'config' | 'stop';
  userId?: string;
  propertyId?: string;
  authToken?: string;
  historySummary?: string;
  webSearchEnabled?: boolean;
  audio?: string; // base64 16kHz PCM16
  text?: string;
}

function formatLiveErrorMessage(raw: string): string {
  if (/API_KEY_INVALID|PERMISSION_DENIED|401|403/i.test(raw)) {
    return 'Voice service authentication failed. Check GEMINI_API_KEY in Settings > Secrets.';
  }
  if (/RESOURCE_EXHAUSTED|429|quota/i.test(raw)) {
    return 'Voice service quota or rate limit reached. Please retry shortly.';
  }
  if (/404|not found/i.test(raw)) {
    return 'Gemini Live voice model endpoint was not found.';
  }
  return 'Voice connection lost or Live API unavailable. Please retry.';
}

export function attachVoiceWebSocketServer(server: import('node:http').Server): void {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request: IncomingMessage, socket, head) => {
    const reqUrl = request.url ?? '';
    if (reqUrl.startsWith('/api/voice/live')) {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    }
  });

  wss.on('connection', (clientWs: WebSocket) => {
    let sessionPromise: Promise<Session> | null = null;
    let initStarted = false;
    let liveSession: Session | null = null;
    let closed = false;
    let hasReportedError = false;
    let webSearchAllowed = true;

    const sendJson = (payload: Record<string, unknown>) => {
      if (!closed && clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    const reportErrorOnce = (rawDetail: string) => {
      if (hasReportedError || closed) return;
      hasReportedError = true;
      sendJson({
        type: 'error',
        message: formatLiveErrorMessage(rawDetail),
      });
    };

    const closeAll = () => {
      if (closed) return;
      closed = true;
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // ignore close errors
        }
        liveSession = null;
      } else if (sessionPromise) {
        void sessionPromise
          .then((s) => {
            try {
              s.close();
            } catch {
              // ignore
            }
          })
          .catch(() => {
            // ignore
          });
      }
      sessionPromise = null;
    };

    clientWs.on('close', closeAll);
    clientWs.on('error', closeAll);

    clientWs.on('message', (raw) => {
      let msg: ClientControlMessage;
      try {
        msg = JSON.parse(raw.toString()) as ClientControlMessage;
      } catch {
        sendJson({ type: 'error', message: 'Invalid voice control payload.' });
        return;
      }

      if (msg.type === 'config') {
        if (typeof msg.webSearchEnabled === 'boolean') {
          webSearchAllowed = msg.webSearchEnabled;
        }
        return;
      }

      if (msg.type === 'init') {
        if (initStarted || sessionPromise) {
          return;
        }
        initStarted = true;

        webSearchAllowed = msg.webSearchEnabled !== false;

        if (!isGeminiConfigured()) {
          sendJson({
            type: 'error',
            code: 'NOT_CONFIGURED',
            message: 'Voice service is not configured. GEMINI_API_KEY is required on the server.',
          });
          clientWs.close();
          return;
        }

        const ai = getGeminiLiveClient();
        if (!ai) {
          sendJson({ type: 'error', message: 'AI client unavailable.' });
          clientWs.close();
          return;
        }

        void (async () => {
          const ctx = await resolveSecurityContextWithToken(
            msg.authToken,
            msg.userId,
            msg.propertyId
          );
          if (closed) return;

          if (!ctx.authorized || !ctx.propertyAccessGranted || !hasCapability(ctx, 'assistant.view')) {
            sendJson({
              type: 'error',
              code: 'ACCESS_DENIED',
              message:
                ctx.denialReason ??
                'Access denied: identity does not have permission for HBA AI Voice on this property.',
            });
            clientWs.close();
            return;
          }

          const operationalData = getAuthorisedOperationalContext(ctx);
        const knowledge = retrieveApprovedKnowledge(
          msg.historySummary || 'today operational guidance',
          ctx,
          { maxResults: 4 }
        );
        const savedReports = retrievePermittedReportsForAi(
          msg.historySummary || 'today arrivals occupancy revenue report',
          ctx,
          { maxResults: 3 }
        );

        let systemInstruction = buildHbaSystemInstruction({
          ctx,
          operationalJson: operationalData ? JSON.stringify(operationalData, null, 2) : null,
          citations: knowledge.citations,
          savedReportsBlock: savedReports.reportsBlock,
          proposedAction: null,
          voiceMode: true,
          webSearchEnabled: webSearchAllowed,
        });

        if (msg.historySummary && msg.historySummary.trim()) {
          systemInstruction += `\n\nCURRENT SESSION CONVERSATION CONTEXT (shared text/voice transcript):\n${msg.historySummary.trim().slice(-3000)}`;
        }

        const lookupApprovedKnowledgeTool: FunctionDeclaration = {
          name: 'lookupApprovedKnowledge',
          description:
            'Search permitted, approved, grounding-eligible internal HBA Knowledge sources for the current user and property.',
          parameters: {
            type: Type.OBJECT,
            properties: {
              query: {
                type: Type.STRING,
                description: 'Topic or operational question to check against approved HBA Knowledge.',
              },
            },
            required: ['query'],
          },
        };

        const searchExternalWebTool: FunctionDeclaration = {
          name: 'searchExternalWeb',
          description:
            'Search live external Web information via Google Search (weather forecasts, local events, road/council alerts, NSW/Australian tourism & caravan park regulations, current public facts) to complement internal HBA data.',
          parameters: {
            type: Type.OBJECT,
            properties: {
              query: {
                type: Type.STRING,
                description: 'Specific search query for external public web information.',
              },
            },
            required: ['query'],
          },
        };

        const functionDeclarations: FunctionDeclaration[] = [
          lookupApprovedKnowledgeTool,
          searchExternalWebTool,
        ];

        const connectingPromise = ai.live.connect({
          model: HBA_VOICE_MODEL,
          config: {
            responseModalities: [Modality.AUDIO],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: 'Zephyr' },
              },
            },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            tools: [{ functionDeclarations }],
            systemInstruction,
          },
          callbacks: {
            onopen: () => {
              // Underlying socket opened; wait for setupComplete before emitting 'ready'
            },
            onmessage: (serverMsg: LiveServerMessage) => {
              const content = serverMsg.serverContent;

              if (content?.inputTranscription?.text) {
                sendJson({
                  type: 'inputTranscript',
                  text: content.inputTranscription.text,
                });
              }

              if (content?.outputTranscription?.text) {
                sendJson({
                  type: 'outputTranscript',
                  text: content.outputTranscription.text,
                });
              }

              for (const part of content?.modelTurn?.parts ?? []) {
                if (part.inlineData?.data) {
                  sendJson({
                    type: 'audio',
                    data: part.inlineData.data,
                  });
                }
              }

              if (content?.interrupted) {
                sendJson({ type: 'interrupted' });
              }

              if (content?.turnComplete) {
                sendJson({ type: 'turnComplete' });
              }

              const toolCalls = serverMsg.toolCall?.functionCalls ?? [];
              if (toolCalls.length > 0 && sessionPromise) {
                void (async () => {
                  const responses = await Promise.all(
                    toolCalls.map(async (call) => {
                      if (call.name === 'lookupApprovedKnowledge') {
                        const q =
                          typeof call.args?.query === 'string' ? call.args.query : '';
                        const fresh = retrieveApprovedKnowledge(q, ctx, { maxResults: 3 });
                        const freshReports = retrievePermittedReportsForAi(q, ctx, { maxResults: 2 });
                        const combined = [...freshReports.citations, ...fresh.citations];
                        sendJson({
                          type: 'citations',
                          citations: combined,
                        });
                        return {
                          id: call.id ?? call.name,
                          name: call.name,
                          response: {
                            citations: combined.map((c) => ({
                              citationId: c.citationId,
                              title: c.title,
                              version: c.version,
                              authority: c.authority,
                              extract: c.extract,
                            })),
                            savedReportsDetail: freshReports.reportsBlock ?? undefined,
                            note:
                              combined.length === 0
                                ? 'No approved HBA Knowledge or saved NewBook report found for this query.'
                                : 'Approved HBA references and/or saved reports retrieved.',
                          },
                        };
                      }

                      if (call.name === 'searchExternalWeb') {
                        if (!webSearchAllowed) {
                          return {
                            id: call.id ?? call.name,
                            name: call.name,
                            response: {
                              note: 'External Web search is currently disabled by the operator. Use only internal HBA data and Approved Work Knowledge.',
                              webSources: [],
                            },
                          };
                        }

                        const q =
                          typeof call.args?.query === 'string' ? call.args.query : '';
                        const webRes = await runExternalWebLookup(q);
                        if (webRes.webSources.length > 0) {
                          sendJson({
                            type: 'webSources',
                            webSources: webRes.webSources,
                            webSearchQueries: webRes.webSearchQueries,
                          });
                        }
                        return {
                          id: call.id ?? call.name,
                          name: call.name,
                          response: {
                            summary: webRes.summary,
                            externalSources: webRes.webSources.map((s) => ({
                              title: s.title,
                              domain: s.domain,
                              uri: s.uri,
                            })),
                            governanceReminder:
                              'These are public External Web sources, not internal HBA policy.',
                          },
                        };
                      }

                      return {
                        id: call.id ?? call.name ?? 'unknown',
                        name: call.name ?? 'unknown',
                        response: { error: 'Unsupported tool.' },
                      };
                    })
                  );

                  const activeSession = await sessionPromise;
                  if (!closed && activeSession) {
                    activeSession.sendToolResponse({
                      functionResponses: responses,
                    });
                  }
                })().catch((toolErr) => {
                  console.error('[LiveVoiceBridge] Tool execution error:', toolErr);
                });
              }
            },
            onerror: (err: unknown) => {
              const errDetail =
                err && typeof err === 'object' && 'message' in err
                  ? String((err as { message?: unknown }).message)
                  : String(err);
              console.error('[LiveVoiceBridge] Live API error:', errDetail);
              reportErrorOnce(errDetail);
            },
            onclose: (ev: unknown) => {
              const closeReason =
                ev && typeof ev === 'object' && 'reason' in ev
                  ? String((ev as { reason?: unknown }).reason)
                  : '';
              if (closeReason) {
                console.error('[LiveVoiceBridge] Live API closed:', closeReason);
                if (/quota|exceeded|error|invalid|denied|unsupported/i.test(closeReason)) {
                  reportErrorOnce(closeReason);
                }
              }
              sendJson({ type: 'closed' });
            },
          },
        });

        sessionPromise = connectingPromise;

        void connectingPromise
          .then((establishedSession) => {
            if (closed) {
              try {
                establishedSession.close();
              } catch {
                // ignore
              }
              return;
            }
            liveSession = establishedSession;
            sendJson({
              type: 'ready',
              model: HBA_VOICE_MODEL,
              citations: knowledge.citations,
            });
          })
          .catch((err) => {
            const detail = err instanceof Error ? err.message : String(err);
            console.error('[LiveVoiceBridge] Failed to open Live session:', detail);
            reportErrorOnce(detail);
            if (clientWs.readyState === WebSocket.OPEN) {
              clientWs.close();
            }
          });
        })().catch((err) => {
          const detail = err instanceof Error ? err.message : String(err);
          console.error('[LiveVoiceBridge] Init verification failed:', detail);
          reportErrorOnce(detail);
          if (clientWs.readyState === WebSocket.OPEN) {
            clientWs.close();
          }
        });

        return;
      }

      if (msg.type === 'audio' && msg.audio && sessionPromise) {
        const audioData = msg.audio;
        void sessionPromise
          .then((session) => {
            if (!closed) {
              session.sendRealtimeInput({
                audio: {
                  data: audioData,
                  mimeType: 'audio/pcm;rate=16000',
                },
              });
            }
          })
          .catch(() => {
            // handled by connect catch
          });
        return;
      }

      if (msg.type === 'text' && msg.text && sessionPromise) {
        const textData = msg.text;
        void sessionPromise
          .then((session) => {
            if (!closed) {
              session.sendClientContent({
                turns: [{ role: 'user', parts: [{ text: textData }] }],
                turnComplete: true,
              });
            }
          })
          .catch(() => {
            // handled by connect catch
          });
        return;
      }

      if (msg.type === 'stop') {
        closeAll();
      }
    });
  });
}
