/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  theme: {
    extend: {
      colors: {
        night: "#0D0B1E",
        panel: "#15132A",
        violet: "#7C3AED",
        cyan: "#06B6D4",
      },
      boxShadow: {
        glow: "0 0 36px rgba(124, 58, 237, 0.18)",
      },
    },
  },
  plugins: [],
};
