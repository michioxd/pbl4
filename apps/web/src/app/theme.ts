import { createTheme } from "@mui/material/styles";
import { viVN } from "@mui/material/locale";

export function createAppTheme(mode: "light" | "dark") {
    return createTheme(
        {
            palette: { mode },
            typography: { fontFamily: '"Google Sans", "Roboto", "Helvetica", "Arial", sans-serif' },
            motion: { reducedMotion: "system" },
        },
        viVN,
    );
}
