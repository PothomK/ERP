package com.erp.common;

import java.util.Locale;

public final class TextValues {
    private TextValues() {}
    public static String trim(String value) { return value == null ? null : value.trim(); }
    public static String code(String value) { return value == null ? null : value.trim().toUpperCase(Locale.ROOT); }
    public static String optional(String value) { return value == null ? "" : value.trim(); }
}
