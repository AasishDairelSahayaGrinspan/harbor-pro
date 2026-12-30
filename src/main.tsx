import React from "react";
import ReactDOM from "react-dom/client";
import { MotionConfig } from "motion/react";
import { DirectionProvider } from "@/components/foundations/direction/direction";
import App from "./App";
import "@/styles/globals.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <MotionConfig reducedMotion="user">
      <DirectionProvider locale="en-US">
        <App />
      </DirectionProvider>
    </MotionConfig>
  </React.StrictMode>,
);
