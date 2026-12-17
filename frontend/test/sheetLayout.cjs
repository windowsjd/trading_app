// InlineBottomSheet rises once the opened sheet reports its own height
// (its travel). react-test-renderer never lays out, so a test following the
// real open → close path reports one for every open sheet.
const { act } = require('react-test-renderer');

function layoutSheets(renderer, height = 320) {
  act(() => {
    const sheets = renderer.root.findAll((node) => typeof node.type === 'string'
      && node.props.accessibilityViewIsModal === true && typeof node.props.onLayout === 'function');
    for (const sheet of sheets) sheet.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 390, height } } });
  });
}

module.exports = { layoutSheets };
