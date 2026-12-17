export type Mode = "teach" | "ideas";

export interface Settings {
  fastModel: string;
  deepModel: string;
  rate: number;
  mode: Mode;
}
