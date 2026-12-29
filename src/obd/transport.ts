export interface Transport {
  readonly label: string;
  /** Mitschnitt der Verbindung für die Fehlersuche. */
  readonly log?: string[];
  open(onData: (text: string) => void, onLost: () => void): Promise<void>;
  write(text: string): Promise<void>;
  close(): Promise<void>;
}
