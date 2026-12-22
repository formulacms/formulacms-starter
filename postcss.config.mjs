import { join } from "node:path"

const config = {
  plugins: {
    [join(process.cwd(), "lib/blocks/authoring/code/light-colours.cjs")]: {},
    "@tailwindcss/postcss": {},
  },
}

export default config
