# PICKSY

**Smart Finds. Better Living.**

PICKSY is an independent product-discovery and YouTube Shorts automation studio focused initially on useful everyday products sold on Amazon US.

## Product goals

- Discover and score relevant products using transparent, repeatable criteria.
- Turn verified product information and permitted product assets into English-language vertical Shorts.
- Keep a human approval step before publishing during the validation phase.
- Collect video and affiliate performance data and use it to improve future product selection and creative decisions.
- Keep the project fully separate from MORO WAVES and DailySong.

## Initial operating assumptions

- Market: United States
- Initial category: everyday home and lifestyle products
- Format: 9:16 YouTube Shorts, typically 20–40 seconds
- Language: English voiceover and captions
- Initial publishing mode: review and approve before upload
- Cost target: start with free/local tools; clearly disclose any paid service or usage limit before adoption

## Project status

This repository contains the PICKSY Studio prototype and a feature branch adding local Wan 2.2 video generation through ComfyUI. Publishing integrations and automated uploads are not configured.

## Documentation

- [Product specification](docs/PRODUCT_SPEC.md)
- [System architecture](docs/ARCHITECTURE.md)
- [Product scoring](docs/PRODUCT_SCORING.md)
- [Development roadmap](docs/ROADMAP.md)

## Safety and compliance

PICKSY must not fabricate hands-on product experience, product features, prices, ratings, review counts, or performance claims. Product images and other assets must be used only when their source and permitted use are clear. Affiliate disclosures and platform requirements must be included where applicable.

## Local Wan 2.2 video generation (feature branch)

The Production page can generate five scene clips sequentially through a local ComfyUI server. The existing Draw Things still-image generator remains available.

Before using the Wan button:

1. Start ComfyUI locally at `http://127.0.0.1:8188`.
2. In ComfyUI, load the tested Wan 2.2 TI2V-5B workflow and export it in **API format** (not the normal UI workflow format).
3. Save the exported JSON as `~/WanStudio/ComfyUI/wan22_api_workflow.json`.
4. The supplied workflow uses positive prompt node `6` and video-size node `55`; PICKSY is configured with those defaults. The app replaces the positive prompt and sets portrait output to 480 × 832 pixels, 49 frames (about 2 seconds at 24 fps).
5. The only required local setting is the workflow file path if you save it elsewhere: `WAN_COMFYUI_WORKFLOW=/absolute/path/to/wan22_api_workflow.json`. The default is `~/WanStudio/ComfyUI/wan22_api_workflow.json`. ComfyUI defaults to `http://127.0.0.1:8188`. Do not commit local settings or generated media.

The service submits one scene at a time, polls ComfyUI history, and stores the resulting local clips under `.picksy-media/`. The Render MP4 action uses those clips when all five are available. Generated clips are local working files and must not be committed.

**Important:** the API workflow JSON and prompt node ID are specific to the workflow exported from the user's ComfyUI instance. Do not guess the node ID. The first end-to-end test should generate only one scene before attempting all five.

## Wan 2.2 generation recovery

- Wan scene progress and completed media IDs are persisted locally in `.picksy-media/wan-jobs.json`.
- The browser stores the active scene job ID in local storage and restores its progress/result when the Content Planner is reopened.
- If a five-scene batch is interrupted while the page is away, completed scenes are retained; select **Continue remaining Wan scenes** to generate only the missing scenes.
- The local ComfyUI process and PICKSY local server must remain running. Closing the browser tab does not itself stop a ComfyUI job, but stopping the Mac, ComfyUI, or the PICKSY server can interrupt recovery.
