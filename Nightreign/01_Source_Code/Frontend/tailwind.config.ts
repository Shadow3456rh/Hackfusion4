import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        // Nordic Civic primary accent (Vibrant Orange)
        brand: {
          50: "#FFF7ED",
          100: "#FFEDD5",
          200: "#FED7AA",
          300: "#FDBA74",
          400: "#FB923C",
          500: "#F97316",   // vibrant orange
          600: "#EA580C",
          700: "#C2410C",
          800: "#9A3412",
          900: "#7C2D12",
        },
        // Deep Slate / Footer dark theme palette
        petrol: {
          50: "#F8FAFC",
          100: "#F1F5F9",
          200: "#E2E8F0",
          300: "#CBD5E1",
          400: "#94A3B8",
          500: "#334155",
          600: "#0F172A",
          700: "#1E293B",
          800: "#0B1120",
          900: "#020617",
        },
        // Cool Mist surface aliases
        cream: {
          50: "#FAFCFB",
          100: "#F1F5F4",
          200: "#E2E8F0",
          300: "#F1F5F9",
          400: "#DCE3E1",
        },
        nordic: {
          bg: "#F1F5F4",
          surface: "#FFFFFF",
          border: "#DCE3E1",
          ink: "#0F172A",
          muted: "#475569",
          softTeal: "#F1F5F9",
          success: "#059669",
          warning: "#F59E0B",
          urgent: "#DC5252",
        },
        // Severity colors
        severity: {
          critical: "#DC5252",
          high: "#F97316",
          medium: "#F59E0B",
          low: "#059669",
        },
        // Status colors
        status: {
          received: "#64748B",
          acknowledged: "#334155",
          inProgress: "#F97316",
          resolved: "#059669",
        },
      },
      fontFamily: {
        sans: ["var(--font-manrope)", "system-ui", "sans-serif"],
        serif: ["var(--font-manrope)", "system-ui", "sans-serif"],
        heading: ["var(--font-manrope)", "system-ui", "sans-serif"],
        body: ["var(--font-manrope)", "system-ui", "sans-serif"],
      },
      borderRadius: {
        "2xl": "1rem",
        "3xl": "1.5rem",
      },
      boxShadow: {
        card: "0 1px 3px 0 rgb(0 0 0 / 0.05), 0 1px 2px -1px rgb(0 0 0 / 0.05)",
        "card-hover": "0 4px 6px -1px rgb(0 0 0 / 0.07), 0 2px 4px -2px rgb(0 0 0 / 0.05)",
        drawer: "0 20px 25px -5px rgb(0 0 0 / 0.1), 0 8px 10px -6px rgb(0 0 0 / 0.1)",
      },
      animation: {
        "pulse-slow": "pulse 3s cubic-bezier(0.4, 0, 0.6, 1) infinite",
        "mic-pulse": "mic-pulse 1.5s ease-in-out infinite",
      },
      keyframes: {
        "mic-pulse": {
          "0%, 100%": { transform: "scale(1)", opacity: "1" },
          "50%": { transform: "scale(1.15)", opacity: "0.8" },
        },
      },
    },
  },
  plugins: [],
};

export default config;
