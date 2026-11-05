/** SRT → WebVTT so sidecar subtitles work in the browser player. */
export function srtToVtt(srt: string) {
  return 'WEBVTT\n\n' + srt.replace(/^﻿/, '').replace(/\r/g, '').replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
}
