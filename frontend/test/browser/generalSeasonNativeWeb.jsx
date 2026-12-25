// The header adapter, with body Text capped by maxFontSizeMultiplier as on the
// device: the home and 리그 headers rely on their caps to fit at 320px.
import React from 'react';
import * as Native from 'react-native-web';
export * from './mainTabHeadersNativeWeb';
const scale = Number(new URLSearchParams(location.search).get('fontScale') ?? 1);
export const Text = React.forwardRef(({ allowFontScaling, maxFontSizeMultiplier, ...props }, ref) => {
  const style = Native.StyleSheet.flatten(props.style) ?? {};
  const factor = allowFontScaling === false ? 1 : maxFontSizeMultiplier ? Math.min(scale, maxFontSizeMultiplier) : scale;
  return <Native.Text {...props} ref={ref} style={[props.style, { fontSize: (style.fontSize ?? 14) * factor,
    ...(style.lineHeight ? { lineHeight: style.lineHeight * factor } : {}) }]} />;
});
