// Bank list from mexico_clabe_banks.csv (clabe_prefix = first 3 digits of a CLABE).
/** Employee bank account. `bank` is the CLABE prefix of the institution (unique per bank). */
export type BankAccount = {
  bank: string;
  /** 18-digit CLABE. */
  number: string;
};
export const MEXICO_BANKS: { prefix: string; name: string }[] = [
  { prefix: "012", name: "BBVA México" },
  { prefix: "002", name: "Banamex" },
  { prefix: "072", name: "Banorte" },
  { prefix: "014", name: "Santander México" },
  { prefix: "021", name: "HSBC México" },
  { prefix: "044", name: "Scotiabank" },
  { prefix: "036", name: "Inbursa" },
  { prefix: "127", name: "Banco Azteca" },
  { prefix: "137", name: "Bancoppel" },
  { prefix: "030", name: "Banco del Bajío" },
  { prefix: "058", name: "Banregio" },
  { prefix: "167", name: "Hey Banco" },
  { prefix: "062", name: "Afirme" },
  { prefix: "042", name: "Mifel" },
  { prefix: "140", name: "Consubanco" },
  { prefix: "130", name: "Compartamos Banco" },
  { prefix: "138", name: "Ualá" },
  { prefix: "170", name: "Revolut Bank México" },
  { prefix: "128", name: "Kapital" },
  { prefix: "154", name: "Banco Covalto" },
  { prefix: "148", name: "Banco PagaTodo" },
  { prefix: "060", name: "Bansi" },
  { prefix: "059", name: "Invex" },
  { prefix: "132", name: "Banco Multiva" },
  { prefix: "145", name: "Banco Base" },
  { prefix: "151", name: "Fundación Dondé Banco" },
  { prefix: "152", name: "Bancrea" },
  { prefix: "147", name: "Bankaool" },
  { prefix: "113", name: "Ve por Más" },
  { prefix: "133", name: "Banco Actinver" },
  { prefix: "112", name: "Banco Monex" },
  { prefix: "136", name: "Intercam Banco" },
  { prefix: "124", name: "Citi México" },
  { prefix: "019", name: "Banjercito" },
  { prefix: "166", name: "Banco del Bienestar" },
  { prefix: "006", name: "Bancomext" },
  { prefix: "009", name: "Banobras" },
  { prefix: "135", name: "Nacional Financiera" },
  { prefix: "168", name: "Sociedad Hipotecaria Federal" },
  { prefix: "106", name: "Bank of America México" },
  { prefix: "110", name: "J.P. Morgan" },
  { prefix: "129", name: "Barclays" },
  { prefix: "141", name: "Volkswagen Bank" },
  { prefix: "150", name: "Banco Inmobiliario Mexicano" },
  { prefix: "155", name: "ICBC México" },
  { prefix: "156", name: "Banco Sabadell" },
  { prefix: "157", name: "Banco Shinhan de México" },
  { prefix: "158", name: "Mizuho Bank México" },
  { prefix: "159", name: "Bank of China México" },
  { prefix: "160", name: "Banco S3 CACEIS México" },
  { prefix: "108", name: "MUFG Bank México" },
];
const BANK_PREFIXES = new Set(MEXICO_BANKS.map((b) => b.prefix));
export function emptyBankAccount(): BankAccount {
  return { bank: "", number: "" };
}
/** Bank whose prefix matches the first 3 digits of a CLABE, or "" when unknown. */
export function bankFromClabe(value: string): string {
  const prefix = value.replace(/\s/g, "").slice(0, 3);
  return BANK_PREFIXES.has(prefix) ? prefix : "";
}
export function validateClabe(clabe: string, allowedPrefixes: Set<string> | null = null) {
  const value = String(clabe).replace(/\s/g, "");
  if (!/^\d{18}$/.test(value)) {
    return { valid: false, reason: "CLABE must have 18 digits" };
  }
  const prefix = value.slice(0, 3);
  if (allowedPrefixes && !allowedPrefixes.has(prefix)) {
    return { valid: false, reason: "Unknown or unsupported bank prefix", prefix };
  }
  const factors = [3, 7, 1];
  const sum = value
    .slice(0, 17)
    .split("")
    .reduce((total, digit, i) => {
      return total + ((Number(digit) * factors[i % 3]) % 10);
    }, 0);
  const expectedCheckDigit = (10 - (sum % 10)) % 10;
  if (Number(value[17]) !== expectedCheckDigit) {
    return { valid: false, reason: "Invalid CLABE check digit", prefix };
  }
  return { valid: true, prefix };
}
/** Returns a translation key suffix for the first problem, or null when the account is empty or valid. */
export function bankAccountError(a: BankAccount | undefined): "bankRequired" | "clabeInvalid" | null {
  if (!a || !a.number.trim()) return null;
  if (!a.bank) return "bankRequired";
  const r = validateClabe(a.number, BANK_PREFIXES);
  return r.valid && r.prefix === a.bank ? null : "clabeInvalid";
}
