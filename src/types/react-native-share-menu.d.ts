declare module 'react-native-share-menu' {
  import type { EmitterSubscription } from 'react-native';

  export interface SharedItem {
    mimeType: string;
    data: string | Array<string | { data?: string; mimeType?: string }>;
    extraData?: Record<string, unknown> | null;
  }

  export type ShareCallback = (share?: SharedItem | null) => void;

  const ShareMenu: {
    getInitialShare: (callback: ShareCallback) => void;
    addNewShareListener: (callback: ShareCallback) => EmitterSubscription;
  };

  export default ShareMenu;
}
