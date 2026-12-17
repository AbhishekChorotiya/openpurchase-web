// Named child frames are properties of their parent window (HTML WindowProxy rules); only the controller frame's name pattern is typed.
interface Window {
  [frameName: `op-ctl-${string}`]: Window | undefined;
}
