import { Box, useTheme } from '@mui/material';
import logoBlue from '../assets/replaice-logo-light.png';
import logoWhite from '../assets/replaice-logo-white.png';

/**
 * Replaice brand wordmark image (deep-blue artwork, transparent PNG).
 * On dark surfaces (dark-mode sidebar) the white mono variant is used.
 */
export function BrandLogo({ onDark, height = 34 }: { onDark?: boolean; height?: number }) {
  const theme = useTheme();
  const useWhite = onDark || theme.palette.mode === 'dark';
  return (
    <Box
      component="img"
      src={useWhite ? logoWhite : logoBlue}
      alt="Replaice Team"
      sx={{
        height,
        width: 'auto',
        maxWidth: '100%',
        display: 'block',
        objectFit: 'contain',
        objectPosition: 'left center',
      }}
    />
  );
}
