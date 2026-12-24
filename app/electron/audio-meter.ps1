Add-Type @"
using System;
using System.Globalization;
using System.Runtime.InteropServices;

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
internal class MMDeviceEnumeratorComObject { }

[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
internal interface IMMDeviceEnumerator {
    int NotImpl1();
    [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppDevice);
}

[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
internal interface IMMDevice {
    [PreserveSig] int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
}

[Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
internal interface IAudioMeterInformation {
    [PreserveSig] int GetPeakValue(out float pfPeak);
}

public static class BobAudioPeak {
    private static readonly IMMDeviceEnumerator enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumeratorComObject());
    public static float Read() {
        IMMDevice device = null;
        object obj = null;
        try {
            Marshal.ThrowExceptionForHR(enumerator.GetDefaultAudioEndpoint(0, 0, out device));
            Guid iid = typeof(IAudioMeterInformation).GUID;
            Marshal.ThrowExceptionForHR(device.Activate(ref iid, 23, IntPtr.Zero, out obj));
            float peak;
            Marshal.ThrowExceptionForHR(((IAudioMeterInformation)obj).GetPeakValue(out peak));
            return peak;
        } finally {
            if (obj != null) Marshal.ReleaseComObject(obj);
            if (device != null) Marshal.ReleaseComObject(device);
        }
    }
}
"@
while ($true) {
    try {
        $peak = [BobAudioPeak]::Read()
        [Console]::Out.WriteLine($peak.ToString("0.000", [System.Globalization.CultureInfo]::InvariantCulture))
        [Console]::Out.Flush()
    } catch {
        [Console]::Out.WriteLine("-1")
        [Console]::Out.Flush()
    }
    Start-Sleep -Milliseconds 80
}
