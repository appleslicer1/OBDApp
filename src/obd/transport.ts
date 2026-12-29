export interface Transport {
  readonly label: string;
  open(onData: (text: string) => void, onLost: () => void): Promise<void>;
  write(text: string): Promise<void>;
  close(): Promise<void>;
}
