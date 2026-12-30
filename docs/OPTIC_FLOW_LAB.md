# Optic flow lab

Run a local static server in this worktree and open `/?tasks-vision&flow`. From
the usual `/?tasks-vision` page, use **Flow lab**. The plain lab boots with no
flow worker. The opt-in flow view starts a synthetic rehearsal. Neither path
opens the camera. No build or extra package is required.

## Try it

- Choose **Camera only**, allow camera access and turn on **Vectors**.
  Hold the camera steady and move a textured object across the image, rotate
  it or bring it closer. A shows the baseline vortex. Motion drives B. No
  person, landmarks or segmentation model is required. This mode switches
  off any active trackers and reuses the stream. A tracker button switches
  back to the person-masked comparison.
- Pick **Twist** and enable **Vectors**. The simulated pose point stays fixed.
  The rotating texture changes B's orbit and leaves A on the seeded orbit.
- **Counterflow** sends two sides in opposite directions. Look at the arrows
  and energy when the signed average is near zero. **Bloom** tests the sign
  of radial motion. **Sweep** moves the anchor as well as the texture.
- Choose **Head**, **Body** or **Hand** from the regular controls to use the
  shared stream. Keep some textured background visible. Try turning your
  shoulders or sweeping both hands apart. Uncheck **video** for trails only.
  The segmenter can miss a hand on its own. If the wall is blank, the lab
  may report *camera uncertain* and withhold the added force.
- **Pause** stops flow and keeps the camera on. Closing the panel ends
  camera-only capture and leaves any selected trackers alone. **Stop camera** shuts
  down all modes in this page through SharedCameraManager. Escape closes the
  panel. Save before closing or resuming. **Save impulses** downloads up to
  30 seconds of applied controls as local JSON, including the common seed,
  source timing, pose displacement rates and the residual forces. The take
  contains no images, masks or landmark positions. Feed the packets in order
  to both vortex step functions for control replay. A rolling excerpt lacks
  its earlier particle history. No network recording or capture endpoint exists.

## Boundaries

- The first `window.OpticFlow.subscribe(fn)` starts the channel. The last
  unsubscribe nulls MotionBus.state.opticFlow and releases the frame callback,
  worker and any mask subscription. Both vortices use seed 417 and the same
  media delta. Camera only skips the mask subscription and uses a fixed anchor.
  In tracked mode the estimator requires a fresh person mask. The lab samples
  a common anchor from the latest hand middle knuckle, body wrist or nose,
  in that order, up to 240 ms old. Flow never writes semantic tracker state.
- Each requestVideoFrameCallback records source generation, presentedFrames,
  mediaTime, presentationTime and callback time. One frame can be in flight.
  The worker downsamples a transferred VideoFrame or ImageBitmap to at most
  160 by 200 and keeps one prior grayscale frame. The result carries arrival
  time and age in ms. Presentation age includes browser scheduling before the
  callback. Neither timing is sensor-to-display latency. The UI reports
  draw-command submission and animation intervals. GPU execution is unmeasured.
- In tracked mode PersonMask independently samples at about 10 Hz. It stamps the source and
  clock before the bitmap copy, publishes empty results as null and rejects
  replaced streams. Flow checks both media and wall clocks, rejects masks
  older than 200 ms and requires matching generation. A 180 ms gap, expired
  result, loss or restart clears motion. Camera-native providers without a web
  video element cannot supply pixels here.
- The sparse grid searches a seven-pixel radius on high-pass patches. Nearby
  matches reject isolated aliases. A deterministic two-point consensus fit on
  background vectors estimates global translation, roll and isotropic zoom.
  In camera-only mode, edge patches vote on camera motion. All moving regions
  can drive the effect. If edge agreement is too weak, the lab reports
  *Camera motion included* and caps confidence at 50%. Tracked mode withholds
  flow when its background estimate fails. Both modes reject low texture and
  exposure steps. Dominant moving backgrounds, parallax, rapid motion outside
  the search range and segmentation boundaries remain failure modes.
- The bus uses raw image coordinates with x right and y down. The display
  mirrors x and curl. Vectors use widths and heights per second. Energy is
  weighted mean normalized speed. Curl is twice clockwise angular rate.
  Expansion is the radial scale rate, half the image-plane divergence.
  Neither establishes physical 3D motion. A 6 by 4 grid of weighted forces
  steers the second vortex in addition to its overall twist and expansion.
- Implementation is original. No donor code or product integration. The arm
  capture page, landmark miss recorder and repeated-frame JPEG recipe are
  excluded from velocity tests.

## Checks on Cylon

The original lab measurements below used local base 4b9ef9e. This branch
ports the lab to 90ec1ec, including its separate arm capture page.

Run `npm test`. The estimator tests generate the exact downscaled bytes
directly at each source timestamp, including skipped intervals and restarts.
At 30 Hz, two seconds each of Twist, Bloom, Sweep and Counterflow give 208
signed checks after excluding turns with absolute normalized slope under 0.25.
206 had the expected sign, two were gated out and none had reversed sign.
The static, shift, roll, zoom and background distractor controls stayed below
0.04 normalized residual speed. Tests also cover mask timing and replacement,
camera shift with foreground motion, texture loss, exposure, cancellation,
mirror direction, worker backpressure and teardown.

A headless Chrome 151 run on this Mac used a 640 by 480, 30 Hz simulated
device with a [MediaPipe test portrait](https://storage.googleapis.com/mediapipe-assets/portrait.jpg). This checks the shared-camera path
and resource competition only. The image and its surroundings move together.
The browser simulation supplies no gesture truth. Face and hand inference
were 5.99 / 9.29 Hz with flow paused and 4.2 / 6.7 Hz with the panel running.
The mask ran at 9.1 Hz. In one eight-second window, 136 of 182 results were
valid at 22.7 results per second. This was a single sequential comparison
under varying load, with the existing presence scheduler. It cannot isolate
the estimator's effect on cadence.

| Milliseconds | p50 | p95 | p99 |
|---|---:|---:|---:|
| Callback to result | 17.3 | 46.8 | 105.5 |
| Presentation to result | 28.6 | 57.3 | 122.1 |
| Main-thread frame acquisition | 0.0 | 0.2 | 0.9 |
| Whole flow worker | 15.5 | 37.7 | 57.3 |
| Estimator inside worker | 9.7 | 21.9 | 49.3 |
| Both views, draw commands | 1.3 | 3.3 | 6.8 |

The camera-free demo generated 240 results in eight seconds, 236 valid,
with callback-to-result p50/p95/p99 of 6.0/7.7/9.3 ms and an animation
interval of 8.3/9.9/10.3 ms. A separate Chromium test-pattern camera
produced zero valid person signals, then Stop camera cleared the workers.
Body restarted at generation 2. One run still showed zero body Hz after
five seconds. A longer repeat confirmed 106 completed body inferences and
8.25 Hz after 12.5 seconds. Browser tests exercised both URLs, pause,
Escape, JSON export, 375 px layout, touch emulation and keyboard controls. No physical camera or phone was used. Test
real gestures, static scenes, shake, occlusion, foreground isolation, jitter,
sustained phone cost and GPU time before considering adoption. Keep this an
experiment unless a same-input comparison shows a useful extra control.
