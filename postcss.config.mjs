import { join } from "node:path"

const config = {
  plugins: {
    [join(process.cwd(), "lib/blocks/authoring/code/light-colours.cjs")]: {},
    "@tailwindcss/postcss": {},
    [join(process.cwd(), "lib/site/light-containers.cjs")]: {},
  },
}

export default config
