package com.chatforworld.mobile;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.util.Locale;

/**
 * Zero-dependency read-only ContentProvider that exposes verified APK files
 * strictly from {@code cacheDir/updates/} to the Android package installer.
 */
public final class UpdateFileProvider extends ContentProvider {
    private static final String APK_MIME = "application/vnd.android.package-archive";
    private static final String[] DEFAULT_COLUMNS = new String[]{
            OpenableColumns.DISPLAY_NAME,
            OpenableColumns.SIZE
    };

    @Override
    public boolean onCreate() {
        return true;
    }

    private File resolveApkFile(Uri uri) throws FileNotFoundException {
        Context ctx = getContext();
        if (ctx == null || uri == null) {
            throw new FileNotFoundException("Invalid update URI");
        }
        String fileName = uri.getLastPathSegment();
        if (fileName == null || fileName.isEmpty()
                || fileName.contains("/") || fileName.contains("\\") || fileName.contains("..")
                || !fileName.matches("[A-Za-z0-9._-]{1,128}")
                || !fileName.toLowerCase(Locale.US).endsWith(".apk")) {
            throw new SecurityException("Rejected invalid APK path segment");
        }

        File updatesDir = new File(ctx.getCacheDir(), "updates");
        File candidate = new File(updatesDir, fileName);
        try {
            File canonicalDir = updatesDir.getCanonicalFile();
            File canonicalFile = candidate.getCanonicalFile();
            String dirPath = canonicalDir.getPath();
            String requiredPrefix = dirPath.endsWith(File.separator) ? dirPath : (dirPath + File.separator);
            if (!canonicalFile.getPath().startsWith(requiredPrefix)) {
                throw new SecurityException("Path traversal blocked");
            }
            if (!canonicalFile.exists() || !canonicalFile.isFile()) {
                throw new FileNotFoundException("APK not found");
            }
            return canonicalFile;
        } catch (IOException ioErr) {
            throw new FileNotFoundException("Failed to resolve APK: " + ioErr.getMessage());
        }
    }

    @Override
    public String getType(Uri uri) {
        return APK_MIME;
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (mode != null && (mode.contains("w") || mode.contains("t") || mode.contains("a"))) {
            throw new SecurityException("UpdateFileProvider is read-only");
        }
        File apkFile = resolveApkFile(uri);
        return ParcelFileDescriptor.open(apkFile, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
        File apkFile;
        try {
            apkFile = resolveApkFile(uri);
        } catch (FileNotFoundException | SecurityException err) {
            return new MatrixCursor(projection != null && projection.length > 0 ? projection : DEFAULT_COLUMNS, 0);
        }

        String[] cols = (projection != null && projection.length > 0) ? projection : DEFAULT_COLUMNS;
        String[] resultCols = new String[cols.length];
        Object[] values = new Object[cols.length];
        int count = 0;
        for (String col : cols) {
            if (OpenableColumns.DISPLAY_NAME.equals(col)) {
                resultCols[count] = OpenableColumns.DISPLAY_NAME;
                values[count] = apkFile.getName();
                count++;
            } else if (OpenableColumns.SIZE.equals(col)) {
                resultCols[count] = OpenableColumns.SIZE;
                values[count] = apkFile.length();
                count++;
            }
        }

        String[] trimmedCols = new String[count];
        Object[] trimmedVals = new Object[count];
        System.arraycopy(resultCols, 0, trimmedCols, 0, count);
        System.arraycopy(values, 0, trimmedVals, 0, count);

        MatrixCursor cursor = new MatrixCursor(trimmedCols, 1);
        cursor.addRow(trimmedVals);
        return cursor;
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        throw new UnsupportedOperationException("UpdateFileProvider is read-only");
    }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException("UpdateFileProvider is read-only");
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException("UpdateFileProvider is read-only");
    }
}
