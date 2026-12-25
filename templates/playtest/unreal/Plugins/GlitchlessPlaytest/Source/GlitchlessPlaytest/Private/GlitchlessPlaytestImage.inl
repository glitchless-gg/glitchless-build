/* Generated from https://github.com/glitchless-gg/glitchless/tree/65e5cc674cef854343f5ae3922114a36668cdc58 by build-playtest-kits.mjs.
MIT License

Copyright (c) 2026 The Glitchless authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

*/
namespace GlitchlessPlaytestImage
{
	TArray<FColor> Shrink(const TArray<FColor>& Src, int32 Width, int32 Height, int32 NewWidth, int32 NewHeight)
	{
		TArray<FColor> Out;
		Out.SetNumUninitialized(NewWidth * NewHeight);
		for (int32 Y = 0; Y < NewHeight; Y++)
		{
			const int32 Y0 = static_cast<int32>(static_cast<int64>(Y) * Height / NewHeight);
			const int32 Y1 = FMath::Max(Y0 + 1, static_cast<int32>(static_cast<int64>(Y + 1) * Height / NewHeight));
			for (int32 X = 0; X < NewWidth; X++)
			{
				const int32 X0 = static_cast<int32>(static_cast<int64>(X) * Width / NewWidth);
				const int32 X1 = FMath::Max(X0 + 1, static_cast<int32>(static_cast<int64>(X + 1) * Width / NewWidth));
				uint32 R = 0;
				uint32 G = 0;
				uint32 B = 0;
				uint32 N = 0;
				for (int32 SY = Y0; SY < Y1; SY++)
				{
					for (int32 SX = X0; SX < X1; SX++)
					{
						const FColor& C = Src[SY * Width + SX];
						R += C.R;
						G += C.G;
						B += C.B;
						N++;
					}
				}
				Out[Y * NewWidth + X] = FColor(static_cast<uint8>(R / N), static_cast<uint8>(G / N), static_cast<uint8>(B / N), 255);
			}
		}
		return Out;
	}

	FString EncodeJpegDataUrl(const TArray<FColor>& Pixels, int32 Width, int32 Height, int32 MaxChars, int32& OutWidth, int32& OutHeight)
	{
		OutWidth = 0;
		OutHeight = 0;
		if (Width <= 0 || Height <= 0 || Pixels.Num() != Width * Height)
		{
			return FString();
		}
		IImageWrapperModule& Module = FModuleManager::LoadModuleChecked<IImageWrapperModule>(TEXT("ImageWrapper"));
		static const struct
		{
			int32 MaxSide;
			int32 Quality;
		} Steps[] = {{960, 70}, {800, 60}, {640, 60}, {480, 50}, {320, 50}}; // every SDK's sizes
		for (const auto& Step : Steps)
		{
			// The longer side, as the Godot and Unity SDKs do: a phone held upright is taller than wide.
			const double Scale = FMath::Min(1.0, static_cast<double>(Step.MaxSide) / FMath::Max(Width, Height));
			const int32 W = FMath::Max(1, FMath::RoundToInt(Width * Scale));
			const int32 H = FMath::Max(1, FMath::RoundToInt(Height * Scale));
			TArray<FColor> Small = W == Width && H == Height ? Pixels : Shrink(Pixels, Width, Height, W, H);
			TSharedPtr<IImageWrapper> Jpeg = Module.CreateImageWrapper(EImageFormat::JPEG);
			if (!Jpeg.IsValid() || !Jpeg->SetRaw(Small.GetData(), Small.Num() * sizeof(FColor), W, H, ERGBFormat::BGRA, 8))
			{
				return FString();
			}
			const TArray64<uint8> Bytes = Jpeg->GetCompressed(Step.Quality);
			const FString Url = FString(TEXT("data:image/jpeg;base64,")) + FBase64::Encode(Bytes.GetData(), static_cast<uint32>(Bytes.Num()));
			if (Url.Len() <= MaxChars)
			{
				OutWidth = W;
				OutHeight = H;
				return Url;
			}
		}
		return FString();
	}
}
