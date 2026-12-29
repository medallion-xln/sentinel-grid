# Medallion XLN creator copilot

Open [Milo](http://127.0.0.1:4350/#medallion) in Sentinel Studio. The direct [Three.js harness](http://127.0.0.1:4350/medallion/) serves the same workspace. Click or drag Milo, dictate up to 30 seconds of English or type a request. Enter sends and Shift+Enter makes a new line. Dictation fills the composer for review. Voice playback is opt-in.

The adapter streams from local Ollama using qwen3:4b-instruct-2507-q4_K_M. The public feed is read-only. No signed-in account or publishing endpoint is connected. Review all generated claims and obtain creator permission before using a third party’s work. The robot, social icons, movement and expressions use code-generated Three.js geometry. The stages reflect actual interface and inference events.

## Teaching

Set your creator profile in Train Milo. Choose Edit & teach on any answer or save a draft and teach the edited version. The local nearest-neighbor classifier is rebuilt from your labeled requests and starter phrases. Auto format predicts a task. Manual format overrides it. Up to two matching examples condition the language model. This does not modify Qwen weights. Forget removes a training example. New conversation clears chat history separately.

The last 80 messages, drafts, up to 32 examples and the profile use browser storage on the current origin. Use the same browser and hostname to return to them. Only local processes receive these inputs. Studio's simulation history excludes chat sessions. Navigating away may interrupt an unfinished generation.

## Local dependencies

- Ollama on loopback port 11434 with the above model
- English dictation via /opt/homebrew/bin/whisper-cli and ~/Library/Application Support/Sentinel Studio/models/ggml-tiny.en-q5_1.bin from ggerganov/whisper.cpp on Hugging Face, SHA-256 c77c5766f1cef09b6b7d47f21b546cbddd4157886b3b5d6d4f709e91e66c7c2b
- macOS say for local WAV replies. Audio uses temporary private files removed after the request.
- Browser microphone permission for dictation and WebGL 2 for the animated view

Run node --test integration/medallion-creator/test.mjs from the repository root for adapter tests.

## Live community signals

Open [Live](http://127.0.0.1:4350/medallion/?tab=live). Studio on port 4350 polls the production guest API 30 seconds after each successful read and retries failures after two minutes. Other ports start on first access or with MILO_SYNC=1. The window covers the first two public posts each for /u/medallionxln and /u/dwaynekshrn, excluding reposts. Only IDs returned by posts/list.php are eligible for posts/comments.php. Comment totals come from the thread. Question and English request counts use the latest 50 replies. No reach, sentiment, conversion or account-wide coverage is inferred.

Each observed format has a Beta(1,1) prior for the fraction of posts receiving any interaction. Refit on each snapshot so removals reverse and rereads do not accumulate evidence. The first read is a baseline. The Studio data folder holds milo-signals.json with derived features and the last 30 changed summaries. Excerpts are memory-only. Stale snapshots are excluded from new chat guidance.

Sentinel Grid v0.1.1 ranks follow-ups using post and thread features and the smoothed estimates. This is an experimental projection, independent of the v0.1.2 personality adapter. Only derived cues and counts enter the local chat prompt. Neither neural checkpoint is fine-tuned.
